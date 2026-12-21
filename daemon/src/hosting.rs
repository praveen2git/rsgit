use crate::store::{HostingAccountSecret, PullRequestItem};
use hmac::{Hmac, Mac};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepoItem {
    pub full_name: String,
    pub clone_url: String,
    pub default_branch: String,
    pub is_private: bool,
    pub description: String,
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("rsgit/0.1")
        .build()
        .map_err(|e| e.to_string())
}

fn github_api_base(host_url: &str) -> String {
    let trimmed = host_url.trim().trim_end_matches('/');
    if trimmed.is_empty() || trimmed == "https://github.com" || trimmed == "https://api.github.com" {
        "https://api.github.com".to_string()
    } else {
        format!("{trimmed}/api/v3")
    }
}

fn gitlab_api_base(host_url: &str) -> String {
    let trimmed = host_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "https://gitlab.com/api/v4".to_string()
    } else {
        format!("{trimmed}/api/v4")
    }
}

pub fn parse_codecommit_region(host_url: &str, remote_url: Option<&str>) -> String {
    for raw in [remote_url.unwrap_or(""), host_url] {
        let lower = raw.trim().to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("codecommit::") {
            if let Some(region) = rest.split("://").next() {
                let r = region.trim();
                if !r.is_empty() && r.contains('-') {
                    return r.to_string();
                }
            }
        }
        for marker in ["git-codecommit.", "codecommit."] {
            if let Some(pos) = lower.find(marker) {
                let after = &lower[pos + marker.len()..];
                if let Some(region) = after.split('.').next() {
                    if !region.is_empty() && region.contains('-') {
                        return region.to_string();
                    }
                }
            }
        }
        if !lower.contains('/') && !lower.contains(':') && lower.contains('-') && lower.len() <= 24 {
            return lower;
        }
    }
    std::env::var("AWS_REGION")
        .or_else(|_| std::env::var("AWS_DEFAULT_REGION"))
        .unwrap_or_else(|_| "us-east-1".to_string())
}

pub fn parse_codecommit_repo(remote_url: &str) -> Option<String> {
    let cleaned = remote_url.trim().trim_end_matches('/').trim_end_matches(".git");
    if let Some(rest) = cleaned.strip_prefix("codecommit::") {
        let repo = rest.split("://").nth(1).unwrap_or(rest).trim_start_matches('/');
        if !repo.is_empty() {
            return Some(repo.to_string());
        }
    }
    if let Some(idx) = cleaned.find("/v1/repos/") {
        let repo = &cleaned[idx + "/v1/repos/".len()..];
        if !repo.is_empty() {
            return Some(repo.to_string());
        }
    }
    cleaned.rsplit('/').next().filter(|s| !s.is_empty()).map(|s| s.to_string())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AwsCredentials {
    pub access_key: String,
    pub secret_key: String,
    pub session_token: Option<String>,
}

fn read_aws_profile_creds(profile: &str) -> Option<AwsCredentials> {
    if profile == "default" {
        if let (Ok(ak), Ok(sk)) = (
            std::env::var("AWS_ACCESS_KEY_ID"),
            std::env::var("AWS_SECRET_ACCESS_KEY"),
        ) {
            if !ak.trim().is_empty() && !sk.trim().is_empty() {
                return Some(AwsCredentials {
                    access_key: ak.trim().to_string(),
                    secret_key: sk.trim().to_string(),
                    session_token: std::env::var("AWS_SESSION_TOKEN").ok().filter(|s| !s.trim().is_empty()),
                });
            }
        }
    }
    let home = dirs::home_dir()?;
    let content = std::fs::read_to_string(home.join(".aws").join("credentials")).ok()?;
    let target_header = format!("[{}]", profile.trim());
    let mut in_section = false;
    let mut ak = None;
    let mut sk = None;
    let mut st = None;
    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_section = line == target_header;
            continue;
        }
        if !in_section {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            match key.as_str() {
                "aws_access_key_id" => ak = Some(val),
                "aws_secret_access_key" => sk = Some(val),
                "aws_session_token" => st = Some(val),
                _ => {}
            }
        }
    }
    match (ak, sk) {
        (Some(a), Some(s)) if !a.is_empty() && !s.is_empty() => Some(AwsCredentials {
            access_key: a,
            secret_key: s,
            session_token: st.filter(|v| !v.is_empty()),
        }),
        _ => None,
    }
}

pub fn parse_aws_credentials(token: &str) -> Result<AwsCredentials, String> {
    let trimmed = token.trim();
    if trimmed.eq_ignore_ascii_case("aws") {
        return read_aws_profile_creds("default")
            .ok_or_else(|| "No AWS credentials found in env vars or ~/.aws/credentials [default]".to_string());
    }
    if let Some(prof) = trimmed.strip_prefix("profile:") {
        let p = prof.trim();
        return read_aws_profile_creds(if p.is_empty() { "default" } else { p })
            .ok_or_else(|| format!("AWS profile '{p}' not found in ~/.aws/credentials"));
    }
    if trimmed.starts_with('{') {
        if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
            let ak = v.get("accessKeyId").and_then(|s| s.as_str()).unwrap_or("").trim();
            let sk = v.get("secretAccessKey").and_then(|s| s.as_str()).unwrap_or("").trim();
            let st = v.get("sessionToken").and_then(|s| s.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            if !ak.is_empty() && !sk.is_empty() {
                return Ok(AwsCredentials {
                    access_key: ak.to_string(),
                    secret_key: sk.to_string(),
                    session_token: st,
                });
            }
        }
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() >= 2 && !parts[0].trim().is_empty() && !parts[1].trim().is_empty() {
        return Ok(AwsCredentials {
            access_key: parts[0].trim().to_string(),
            secret_key: parts[1].trim().to_string(),
            session_token: parts
                .get(2)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
        });
    }
    Err("AWS CodeCommit expects ACCESS_KEY_ID:SECRET_ACCESS_KEY (or 'aws' / 'profile:<name>')".to_string())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac accepts any key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

fn utc_amz_timestamps() -> (String, String) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    let ss = rem % 60;

    let z = days + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    if m <= 2 {
        y += 1;
    }
    let date_stamp = format!("{y:04}{m:02}{d:02}");
    let amz_date = format!("{date_stamp}T{hh:02}{mm:02}{ss:02}Z");
    (date_stamp, amz_date)
}

pub fn build_sigv4_auth_header(
    region: &str,
    host: &str,
    target_op: &str,
    payload: &str,
    creds: &AwsCredentials,
    date_stamp: &str,
    amz_date: &str,
) -> String {
    let payload_hash = sha256_hex(payload.as_bytes());
    let target_hdr = format!("CodeCommit_20150413.{target_op}");
    let (canonical_headers, signed_headers) = match &creds.session_token {
        Some(tok) => (
            format!(
                "content-type:application/x-amz-json-1.1\nhost:{host}\nx-amz-date:{amz_date}\nx-amz-security-token:{tok}\nx-amz-target:{target_hdr}\n"
            ),
            "content-type;host;x-amz-date;x-amz-security-token;x-amz-target",
        ),
        None => (
            format!(
                "content-type:application/x-amz-json-1.1\nhost:{host}\nx-amz-date:{amz_date}\nx-amz-target:{target_hdr}\n"
            ),
            "content-type;host;x-amz-date;x-amz-target",
        ),
    };
    let canonical_request =
        format!("POST\n/\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}");
    let credential_scope = format!("{date_stamp}/{region}/codecommit/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );
    let k_date = hmac_sha256(format!("AWS4{}", creds.secret_key).as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"codecommit");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let sig = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));
    format!(
        "AWS4-HMAC-SHA256 Credential={}/{credential_scope}, SignedHeaders={signed_headers}, Signature={sig}",
        creds.access_key
    )
}

async fn codecommit_rpc(
    client: &reqwest::Client,
    region: &str,
    creds: &AwsCredentials,
    target_op: &str,
    body_json: Value,
) -> Result<Value, String> {
    let host = format!("codecommit.{region}.amazonaws.com");
    let url = format!("https://{host}/");
    let payload = body_json.to_string();
    let (date_stamp, amz_date) = utc_amz_timestamps();
    let auth = build_sigv4_auth_header(
        region,
        &host,
        target_op,
        &payload,
        creds,
        &date_stamp,
        &amz_date,
    );
    let mut req = client
        .post(&url)
        .header("Content-Type", "application/x-amz-json-1.1")
        .header("X-Amz-Date", &amz_date)
        .header("X-Amz-Target", format!("CodeCommit_20150413.{target_op}"))
        .header("Authorization", auth)
        .body(payload);
    if let Some(ref tok) = creds.session_token {
        req = req.header("X-Amz-Security-Token", tok);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("AWS CodeCommit request failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("AWS CodeCommit error ({status}): {text}"));
    }
    serde_json::from_str(&text).map_err(|e| format!("AWS CodeCommit invalid JSON: {e}"))
}

pub async fn verify_hosting_token(
    provider: &str,
    host_url: &str,
    token: &str,
) -> Result<String, String> {
    let client = http_client()?;
    match provider {
        "github" => {
            let url = format!("{}/user", github_api_base(host_url));
            let resp = client
                .get(&url)
                .bearer_auth(token)
                .send()
                .await
                .map_err(|e| format!("GitHub request failed: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("GitHub auth failed ({})", resp.status()));
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            body.get("login")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .ok_or_else(|| "GitHub response missing login".to_string())
        }
        "gitlab" => {
            let url = format!("{}/user", gitlab_api_base(host_url));
            let resp = client
                .get(&url)
                .header("PRIVATE-TOKEN", token)
                .send()
                .await
                .map_err(|e| format!("GitLab request failed: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("GitLab auth failed ({})", resp.status()));
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            body.get("username")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .ok_or_else(|| "GitLab response missing username".to_string())
        }
        "bitbucket" => {
            let resp = client
                .get("https://api.bitbucket.org/2.0/user")
                .bearer_auth(token)
                .send()
                .await
                .map_err(|e| format!("Bitbucket request failed: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("Bitbucket auth failed ({})", resp.status()));
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            body.get("username")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .ok_or_else(|| "Bitbucket response missing username".to_string())
        }
        "codecommit" => {
            let region = parse_codecommit_region(host_url, None);
            let creds = parse_aws_credentials(token)?;
            let _ = codecommit_rpc(
                &client,
                &region,
                &creds,
                "ListRepositories",
                serde_json::json!({}),
            )
            .await?;
            let prefix: String = creds.access_key.chars().take(8).collect();
            Ok(format!("aws:{prefix}@{region}"))
        }
        _ => Err("Unsupported provider".to_string()),
    }
}

pub async fn list_remote_repos(
    account: &HostingAccountSecret,
    query: Option<&str>,
    page: usize,
) -> Result<Vec<RemoteRepoItem>, String> {
    let client = http_client()?;
    let page_num = page.max(1);
    let q_lower = query.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());

    let items = match account.provider.as_str() {
        "github" => {
            let url = format!(
                "{}/user/repos?per_page=50&page={}&sort=updated",
                github_api_base(&account.host_url),
                page_num
            );
            let resp = client
                .get(&url)
                .bearer_auth(&account.token_secret)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("GitHub repos failed ({})", resp.status()));
            }
            let arr: Vec<Value> = resp.json().await.map_err(|e| e.to_string())?;
            arr.into_iter()
                .filter_map(|v| {
                    Some(RemoteRepoItem {
                        full_name: v.get("full_name")?.as_str()?.to_string(),
                        clone_url: v.get("clone_url")?.as_str()?.to_string(),
                        default_branch: v
                            .get("default_branch")
                            .and_then(|b| b.as_str())
                            .unwrap_or("main")
                            .to_string(),
                        is_private: v.get("private").and_then(|b| b.as_bool()).unwrap_or(false),
                        description: v
                            .get("description")
                            .and_then(|d| d.as_str())
                            .unwrap_or("")
                            .to_string(),
                    })
                })
                .collect()
        }
        "gitlab" => {
            let url = format!(
                "{}/projects?membership=true&per_page=50&page={}",
                gitlab_api_base(&account.host_url),
                page_num
            );
            let resp = client
                .get(&url)
                .header("PRIVATE-TOKEN", &account.token_secret)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("GitLab projects failed ({})", resp.status()));
            }
            let arr: Vec<Value> = resp.json().await.map_err(|e| e.to_string())?;
            arr.into_iter()
                .filter_map(|v| {
                    Some(RemoteRepoItem {
                        full_name: v.get("path_with_namespace")?.as_str()?.to_string(),
                        clone_url: v.get("http_url_to_repo")?.as_str()?.to_string(),
                        default_branch: v
                            .get("default_branch")
                            .and_then(|b| b.as_str())
                            .unwrap_or("main")
                            .to_string(),
                        is_private: v
                            .get("visibility")
                            .and_then(|s| s.as_str())
                            .map(|s| s == "private")
                            .unwrap_or(false),
                        description: v
                            .get("description")
                            .and_then(|d| d.as_str())
                            .unwrap_or("")
                            .to_string(),
                    })
                })
                .collect()
        }
        "codecommit" => {
            let region = parse_codecommit_region(&account.host_url, None);
            let creds = parse_aws_credentials(&account.token_secret)?;
            let list_val = codecommit_rpc(
                &client,
                &region,
                &creds,
                "ListRepositories",
                serde_json::json!({ "sortBy": "lastModifiedDate", "order": "descending" }),
            )
            .await?;
            let names: Vec<String> = list_val
                .get("repositories")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|r| r.get("repositoryName").and_then(|n| n.as_str()).map(|s| s.to_string()))
                        .take(25)
                        .collect()
                })
                .unwrap_or_default();
            if names.is_empty() {
                vec![]
            } else {
                let batch_val = codecommit_rpc(
                    &client,
                    &region,
                    &creds,
                    "BatchGetRepositories",
                    serde_json::json!({ "repositoryNames": names }),
                )
                .await?;
                batch_val
                    .get("repositories")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| {
                                let name = v.get("repositoryName")?.as_str()?.to_string();
                                let clone_url = v
                                    .get("cloneUrlHttp")
                                    .and_then(|u| u.as_str())
                                    .map(|s| s.to_string())
                                    .unwrap_or_else(|| {
                                        format!("https://git-codecommit.{region}.amazonaws.com/v1/repos/{name}")
                                    });
                                Some(RemoteRepoItem {
                                    full_name: name,
                                    clone_url,
                                    default_branch: v
                                        .get("defaultBranch")
                                        .and_then(|b| b.as_str())
                                        .unwrap_or("main")
                                        .to_string(),
                                    is_private: true,
                                    description: v
                                        .get("repositoryDescription")
                                        .and_then(|d| d.as_str())
                                        .unwrap_or("")
                                        .to_string(),
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            }
        }
        _ => vec![],
    };

    Ok(match q_lower {
        Some(term) => items
            .into_iter()
            .filter(|r| {
                r.full_name.to_lowercase().contains(&term)
                    || r.description.to_lowercase().contains(&term)
            })
            .collect(),
        None => items,
    })
}

pub fn parse_owner_repo(remote_url: &str) -> Option<(String, String)> {
    let cleaned = remote_url.trim().trim_end_matches(".git");
    if let Some(rest) = cleaned.split(':').nth(1) {
        if cleaned.starts_with("git@") {
            let mut parts = rest.splitn(2, '/');
            let owner = parts.next()?.to_string();
            let repo = parts.next()?.to_string();
            return Some((owner, repo));
        }
    }
    let after_scheme = cleaned.split("://").nth(1).unwrap_or(cleaned);
    let mut segs = after_scheme.split('/').skip(1);
    let owner = segs.next()?.to_string();
    let repo = segs.collect::<Vec<_>>().join("/");
    if owner.is_empty() || repo.is_empty() {
        None
    } else {
        Some((owner, repo))
    }
}

pub async fn fetch_pull_requests(
    account: &HostingAccountSecret,
    repo_id: &str,
    remote_url: &str,
    etag: Option<&str>,
) -> Result<(Option<Vec<PullRequestItem>>, Option<String>), String> {
    let (owner, repo_name) = parse_owner_repo(remote_url)
        .ok_or_else(|| "Could not parse owner/repo from remote URL".to_string())?;
    let client = http_client()?;

    match account.provider.as_str() {
        "github" => {
            let url = format!(
                "{}/repos/{}/{}/pulls?state=all&per_page=30",
                github_api_base(&account.host_url),
                owner,
                repo_name
            );
            let mut req = client.get(&url).bearer_auth(&account.token_secret);
            if let Some(tag) = etag {
                req = req.header("If-None-Match", tag);
            }
            let resp = req.send().await.map_err(|e| e.to_string())?;
            if resp.status() == reqwest::StatusCode::NOT_MODIFIED {
                return Ok((None, etag.map(|s| s.to_string())));
            }
            if !resp.status().is_success() {
                return Err(format!("GitHub PR fetch failed ({})", resp.status()));
            }
            let new_etag = resp
                .headers()
                .get("etag")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let arr: Vec<Value> = resp.json().await.map_err(|e| e.to_string())?;
            let prs = arr
                .into_iter()
                .filter_map(|v| {
                    let state = v.get("state")?.as_str()?;
                    let merged = v.get("merged_at").map(|m| !m.is_null()).unwrap_or(false);
                    let draft = v.get("draft").and_then(|d| d.as_bool()).unwrap_or(false);
                    let norm_status = if merged {
                        "merged"
                    } else if draft {
                        "draft"
                    } else if state == "open" {
                        "open"
                    } else {
                        "closed"
                    };
                    Some(PullRequestItem {
                        id: uuid::Uuid::new_v4().to_string(),
                        repository_id: repo_id.to_string(),
                        hosting_account_id: Some(account.id.clone()),
                        provider_pr_number: v.get("number")?.as_i64()?,
                        title: v.get("title")?.as_str()?.to_string(),
                        author_handle: v
                            .get("user")
                            .and_then(|u| u.get("login"))
                            .and_then(|l| l.as_str())
                            .unwrap_or("unknown")
                            .to_string(),
                        source_branch: v
                            .get("head")
                            .and_then(|h| h.get("ref"))
                            .and_then(|r| r.as_str())
                            .unwrap_or("")
                            .to_string(),
                        target_branch: v
                            .get("base")
                            .and_then(|b| b.get("ref"))
                            .and_then(|r| r.as_str())
                            .unwrap_or("")
                            .to_string(),
                        merge_base_sha: v
                            .get("head")
                            .and_then(|h| h.get("sha"))
                            .and_then(|s| s.as_str())
                            .map(|s| s.to_string()),
                        status: norm_status.to_string(),
                        html_url: v.get("html_url")?.as_str()?.to_string(),
                        synced_at: String::new(),
                    })
                })
                .collect();
            Ok((Some(prs), new_etag))
        }
        "gitlab" => {
            let project_encoded = format!("{owner}%2F{repo_name}");
            let url = format!(
                "{}/projects/{}/merge_requests?state=all&per_page=30",
                gitlab_api_base(&account.host_url),
                project_encoded
            );
            let resp = client
                .get(&url)
                .header("PRIVATE-TOKEN", &account.token_secret)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("GitLab MR fetch failed ({})", resp.status()));
            }
            let arr: Vec<Value> = resp.json().await.map_err(|e| e.to_string())?;
            let prs = arr
                .into_iter()
                .filter_map(|v| {
                    let state = v.get("state")?.as_str()?;
                    let norm_status = match state {
                        "opened" => "open",
                        "merged" => "merged",
                        _ => "closed",
                    };
                    Some(PullRequestItem {
                        id: uuid::Uuid::new_v4().to_string(),
                        repository_id: repo_id.to_string(),
                        hosting_account_id: Some(account.id.clone()),
                        provider_pr_number: v.get("iid")?.as_i64()?,
                        title: v.get("title")?.as_str()?.to_string(),
                        author_handle: v
                            .get("author")
                            .and_then(|u| u.get("username"))
                            .and_then(|l| l.as_str())
                            .unwrap_or("unknown")
                            .to_string(),
                        source_branch: v.get("source_branch")?.as_str()?.to_string(),
                        target_branch: v.get("target_branch")?.as_str()?.to_string(),
                        merge_base_sha: v
                            .get("sha")
                            .and_then(|s| s.as_str())
                            .map(|s| s.to_string()),
                        status: norm_status.to_string(),
                        html_url: v.get("web_url")?.as_str()?.to_string(),
                        synced_at: String::new(),
                    })
                })
                .collect();
            Ok((Some(prs), None))
        }
        "codecommit" => {
            let repo_name = parse_codecommit_repo(remote_url)
                .ok_or_else(|| "Could not parse AWS CodeCommit repository name from URL".to_string())?;
            let region = parse_codecommit_region(&account.host_url, Some(remote_url));
            let creds = parse_aws_credentials(&account.token_secret)?;
            let list_val = codecommit_rpc(
                &client,
                &region,
                &creds,
                "ListPullRequests",
                serde_json::json!({ "repositoryName": repo_name, "maxResults": 30 }),
            )
            .await?;
            let ids: Vec<String> = list_val
                .get("pullRequestIds")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let mut prs = Vec::new();
            for pr_id in ids {
                if let Ok(pr_val) = codecommit_rpc(
                    &client,
                    &region,
                    &creds,
                    "GetPullRequest",
                    serde_json::json!({ "pullRequestId": pr_id }),
                )
                .await
                {
                    if let Some(pr) = pr_val.get("pullRequest") {
                        let status_raw = pr.get("pullRequestStatus").and_then(|s| s.as_str()).unwrap_or("OPEN");
                        let targets = pr.get("pullRequestTargets").and_then(|t| t.as_array());
                        let first_t = targets.and_then(|a| a.first());
                        let is_merged = first_t
                            .and_then(|t| t.get("mergeMetadata"))
                            .and_then(|m| m.get("isMerged"))
                            .and_then(|b| b.as_bool())
                            .unwrap_or(false);
                        let norm_status = if is_merged {
                            "merged"
                        } else if status_raw.eq_ignore_ascii_case("OPEN") {
                            "open"
                        } else {
                            "closed"
                        };
                        let pr_num = pr
                            .get("pullRequestId")
                            .and_then(|s| s.as_str())
                            .and_then(|s| s.parse::<i64>().ok())
                            .unwrap_or(1);
                        let source_ref = first_t
                            .and_then(|t| t.get("sourceReference"))
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .trim_start_matches("refs/heads/")
                            .to_string();
                        let target_ref = first_t
                            .and_then(|t| t.get("destinationReference"))
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .trim_start_matches("refs/heads/")
                            .to_string();
                        let author_handle = pr
                            .get("authorArn")
                            .and_then(|s| s.as_str())
                            .and_then(|a| a.rsplit('/').next())
                            .unwrap_or("aws")
                            .to_string();
                        prs.push(PullRequestItem {
                            id: uuid::Uuid::new_v4().to_string(),
                            repository_id: repo_id.to_string(),
                            hosting_account_id: Some(account.id.clone()),
                            provider_pr_number: pr_num,
                            title: pr
                                .get("title")
                                .and_then(|t| t.as_str())
                                .unwrap_or("Pull Request")
                                .to_string(),
                            author_handle,
                            source_branch: source_ref,
                            target_branch: target_ref,
                            merge_base_sha: first_t
                                .and_then(|t| t.get("mergeBase"))
                                .and_then(|s| s.as_str())
                                .map(|s| s.to_string()),
                            status: norm_status.to_string(),
                            html_url: format!(
                                "https://{region}.console.aws.amazon.com/codesuite/codecommit/repositories/{repo_name}/pull-requests/{pr_num}"
                            ),
                            synced_at: String::new(),
                        });
                    }
                }
            }
            Ok((Some(prs), None))
        }
        _ => Err("PR sync supports GitHub, GitLab, and AWS CodeCommit".to_string()),
    }
}

pub async fn create_pull_request(
    account: &HostingAccountSecret,
    repo_id: &str,
    remote_url: &str,
    title: &str,
    body: &str,
    head: &str,
    base: &str,
) -> Result<PullRequestItem, String> {
    let (owner, repo_name) = parse_owner_repo(remote_url)
        .ok_or_else(|| "Could not parse owner/repo from remote URL".to_string())?;
    let client = http_client()?;

    match account.provider.as_str() {
        "github" => {
            let url = format!(
                "{}/repos/{}/{}/pulls",
                github_api_base(&account.host_url),
                owner,
                repo_name
            );
            let resp = client
                .post(&url)
                .bearer_auth(&account.token_secret)
                .json(&serde_json::json!({
                    "title": title,
                    "body": body,
                    "head": head,
                    "base": base,
                }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                let err_txt = resp.text().await.unwrap_or_default();
                return Err(format!("GitHub create PR failed: {err_txt}"));
            }
            let v: Value = resp.json().await.map_err(|e| e.to_string())?;
            Ok(PullRequestItem {
                id: uuid::Uuid::new_v4().to_string(),
                repository_id: repo_id.to_string(),
                hosting_account_id: Some(account.id.clone()),
                provider_pr_number: v.get("number").and_then(|n| n.as_i64()).unwrap_or(1),
                title: title.to_string(),
                author_handle: account.username.clone(),
                source_branch: head.to_string(),
                target_branch: base.to_string(),
                merge_base_sha: None,
                status: "open".to_string(),
                html_url: v
                    .get("html_url")
                    .and_then(|u| u.as_str())
                    .unwrap_or("")
                    .to_string(),
                synced_at: String::new(),
            })
        }
        "codecommit" => {
            let cc_repo = parse_codecommit_repo(remote_url)
                .ok_or_else(|| "Could not parse AWS CodeCommit repository name from URL".to_string())?;
            let region = parse_codecommit_region(&account.host_url, Some(remote_url));
            let creds = parse_aws_credentials(&account.token_secret)?;
            let res = codecommit_rpc(
                &client,
                &region,
                &creds,
                "CreatePullRequest",
                serde_json::json!({
                    "title": title,
                    "description": body,
                    "targets": [{
                        "repositoryName": cc_repo,
                        "sourceReference": head,
                        "destinationReference": base,
                    }],
                }),
            )
            .await?;
            let pr_num = res
                .get("pullRequest")
                .and_then(|p| p.get("pullRequestId"))
                .and_then(|s| s.as_str())
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(1);
            Ok(PullRequestItem {
                id: uuid::Uuid::new_v4().to_string(),
                repository_id: repo_id.to_string(),
                hosting_account_id: Some(account.id.clone()),
                provider_pr_number: pr_num,
                title: title.to_string(),
                author_handle: account.username.clone(),
                source_branch: head.to_string(),
                target_branch: base.to_string(),
                merge_base_sha: None,
                status: "open".to_string(),
                html_url: format!(
                    "https://{region}.console.aws.amazon.com/codesuite/codecommit/repositories/{cc_repo}/pull-requests/{pr_num}"
                ),
                synced_at: String::new(),
            })
        }
        _ => Err("Create PR via API currently supports GitHub and AWS CodeCommit".to_string()),
    }
}

pub async fn review_pull_request(
    account: &HostingAccountSecret,
    remote_url: &str,
    pr_number: i64,
    action: &str,
    body: Option<&str>,
) -> Result<String, String> {
    let (owner, repo_name) = parse_owner_repo(remote_url)
        .ok_or_else(|| "Could not parse owner/repo from remote URL".to_string())?;
    let client = http_client()?;

    if account.provider == "codecommit" {
        let cc_repo = parse_codecommit_repo(remote_url)
            .ok_or_else(|| "Could not parse AWS CodeCommit repository name from URL".to_string())?;
        let region = parse_codecommit_region(&account.host_url, Some(remote_url));
        let creds = parse_aws_credentials(&account.token_secret)?;
        let pr_id = pr_number.to_string();
        let pr_val = codecommit_rpc(
            &client,
            &region,
            &creds,
            "GetPullRequest",
            serde_json::json!({ "pullRequestId": pr_id }),
        )
        .await?;
        let pr_obj = pr_val
            .get("pullRequest")
            .ok_or_else(|| "AWS CodeCommit pullRequest missing".to_string())?;
        let revision_id = pr_obj.get("revisionId").and_then(|s| s.as_str()).unwrap_or("");
        let target0 = pr_obj.get("pullRequestTargets").and_then(|t| t.as_array()).and_then(|a| a.first());
        let before_sha = target0.and_then(|t| t.get("destinationCommit")).and_then(|s| s.as_str()).unwrap_or("");
        let after_sha = target0.and_then(|t| t.get("sourceCommit")).and_then(|s| s.as_str()).unwrap_or("");
        return match action {
            "comment" => {
                let text = body.unwrap_or("").trim();
                if text.is_empty() {
                    return Err("Comment body cannot be empty".to_string());
                }
                codecommit_rpc(
                    &client,
                    &region,
                    &creds,
                    "PostCommentForPullRequest",
                    serde_json::json!({
                        "pullRequestId": pr_id,
                        "repositoryName": cc_repo,
                        "beforeCommitId": before_sha,
                        "afterCommitId": after_sha,
                        "content": text,
                    }),
                )
                .await?;
                Ok("Comment posted to AWS CodeCommit".to_string())
            }
            "approve" => {
                codecommit_rpc(
                    &client,
                    &region,
                    &creds,
                    "UpdatePullRequestApprovalState",
                    serde_json::json!({
                        "pullRequestId": pr_id,
                        "revisionId": revision_id,
                        "approvalState": "APPROVE",
                    }),
                )
                .await?;
                Ok("AWS CodeCommit PR approved".to_string())
            }
            "merge" => {
                let ff = codecommit_rpc(
                    &client,
                    &region,
                    &creds,
                    "MergePullRequestByFastForward",
                    serde_json::json!({
                        "pullRequestId": pr_id,
                        "repositoryName": cc_repo,
                    }),
                )
                .await;
                if ff.is_err() {
                    codecommit_rpc(
                        &client,
                        &region,
                        &creds,
                        "MergePullRequestByThreeWay",
                        serde_json::json!({
                            "pullRequestId": pr_id,
                            "repositoryName": cc_repo,
                        }),
                    )
                    .await?;
                }
                Ok("AWS CodeCommit PR merged".to_string())
            }
            _ => Err("Unsupported review action".to_string()),
        };
    }

    if account.provider != "github" {
        return Err("PR review actions currently support GitHub and AWS CodeCommit".to_string());
    }

    let base = github_api_base(&account.host_url);
    match action {
        "comment" => {
            let text = body.unwrap_or("").trim();
            if text.is_empty() {
                return Err("Comment body cannot be empty".to_string());
            }
            let url = format!("{base}/repos/{owner}/{repo_name}/issues/{pr_number}/comments");
            let resp = client
                .post(&url)
                .bearer_auth(&account.token_secret)
                .json(&serde_json::json!({ "body": text }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("Comment failed ({})", resp.status()));
            }
            Ok("Comment posted".to_string())
        }
        "approve" => {
            let url = format!("{base}/repos/{owner}/{repo_name}/pulls/{pr_number}/reviews");
            let resp = client
                .post(&url)
                .bearer_auth(&account.token_secret)
                .json(&serde_json::json!({
                    "event": "APPROVE",
                    "body": body.unwrap_or("Approved from rsgit"),
                }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("Approve failed ({})", resp.status()));
            }
            Ok("Pull request approved".to_string())
        }
        "merge" => {
            let url = format!("{base}/repos/{owner}/{repo_name}/pulls/{pr_number}/merge");
            let resp = client
                .put(&url)
                .bearer_auth(&account.token_secret)
                .json(&serde_json::json!({ "merge_method": "merge" }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !resp.status().is_success() {
                return Err(format!("Merge failed ({})", resp.status()));
            }
            Ok("Pull request merged".to_string())
        }
        _ => Err("Unsupported review action".to_string()),
    }
}
