pub mod auth;
pub mod cloud;
pub mod crypto;
pub mod git_engine;
pub mod hosting;
pub mod mutex;
pub mod routes;
pub mod store;
pub mod vault;

use auth::{require_api_auth, require_local_host, AuthConfig};
use axum::{
    http::{header, StatusCode, Uri},
    middleware,
    response::{IntoResponse, Response},
    Router,
};
use cloud::{cloud_router, spawn_background_jobs, CloudState, RateLimiter};
use include_dir::{include_dir, Dir};
use mutex::RepoMutexRegistry;
use routes::{AppState, FolderPickerFn};
use std::future::Future;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use store::Store;
use tokio::net::TcpListener;
use tower_http::services::{ServeDir, ServeFile};

static EMBEDDED_UI: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../ui/dist");

#[derive(Default)]
pub struct DaemonConfig {
    pub port: u16,
    pub db_path: Option<PathBuf>,
    pub ui_dir: Option<PathBuf>,
    pub seed_demo: bool,
    pub folder_picker: Option<FolderPickerFn>,
}

pub struct StartedDaemon {
    pub port: u16,
    pub token: String,
    pub url: String,
    serve_fut: Pin<Box<dyn Future<Output = Result<(), std::io::Error>> + Send>>,
}

impl StartedDaemon {
    pub async fn serve(self) -> Result<(), std::io::Error> {
        self.serve_fut.await
    }
}

/// Resolve SQLite database location, preferring `<exe_dir>/data/workbench.db`
/// when running from a portable bundle containing `rsgit.portable` or `data/`.
pub fn default_db_path() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("rsgit.portable").is_file()
                || dir.join("data").is_dir()
            {
                return dir.join("data").join("workbench.db");
            }
        }
    }
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("rsgit").join("workbench.db")
}

fn mime_for_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        _ => "application/octet-stream",
    }
}

async fn serve_embedded_ui(uri: Uri) -> Response {
    let rel = uri.path().trim_start_matches('/');
    let target = if rel.is_empty() { "index.html" } else { rel };
    let file = EMBEDDED_UI
        .get_file(target)
        .or_else(|| EMBEDDED_UI.get_file("index.html"));

    match file {
        Some(f) => {
            let mime = mime_for_path(f.path().to_str().unwrap_or("index.html"));
            ([(header::CONTENT_TYPE, mime)], f.contents()).into_response()
        }
        None => (StatusCode::NOT_FOUND, "Embedded UI assets missing").into_response(),
    }
}

pub async fn start_daemon(config: DaemonConfig) -> Result<StartedDaemon, String> {
    let db_path = config.db_path.unwrap_or_else(default_db_path);
    let store = Store::open(&db_path).map_err(|e| format!("Failed to open SQLite store: {e}"))?;
    if config.seed_demo {
        let _ = store.seed_demo_data();
    }
    spawn_background_jobs(store.clone());

    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], config.port)))
        .await
        .map_err(|e| format!("Failed to bind loopback port: {e}"))?;
    let bound_port = listener
        .local_addr()
        .map_err(|e| format!("local_addr failed: {e}"))?
        .port();

    let auth = AuthConfig::new(bound_port);
    if let Ok(prefs) = store.get_preferences(store::DEFAULT_USER_ID) {
        git_engine::set_git_binary_override(&prefs.git_path);
    }
    let vault = vault::CredentialVault::new(db_path);
    let state = AppState {
        store: store.clone(),
        mutexes: RepoMutexRegistry::default(),
        folder_picker: config.folder_picker,
        vault,
    };
    let cloud_state = CloudState {
        store,
        limiter: RateLimiter::default(),
    };

    let api = routes::api_router()
        .with_state(state)
        .layer(middleware::from_fn_with_state(auth.clone(), require_api_auth));

    let cloud_api = cloud_router().with_state(cloud_state);

    let base = Router::new()
        .nest("/api/local", api)
        .nest("/api/cloud", cloud_api);

    let app = if let Some(ui_dir) = config.ui_dir {
        let index_file = ui_dir.join("index.html");
        let static_service = ServeDir::new(&ui_dir).not_found_service(ServeFile::new(index_file));
        base.fallback_service(static_service)
    } else {
        base.fallback(serve_embedded_ui)
    }
    .layer(middleware::from_fn_with_state(auth.clone(), require_local_host));

    let url = format!("http://127.0.0.1:{bound_port}/#token={}", auth.token);
    let token = auth.token.clone();

    Ok(StartedDaemon {
        port: bound_port,
        token,
        url,
        serve_fut: Box::pin(async move { axum::serve(listener, app).await }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::{header, HeaderMap, HeaderValue};

    #[test]
    fn host_and_origin_validation_blocks_dns_rebinding() {
        let auth = AuthConfig::new(43123);
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, HeaderValue::from_static("evil.example:43123"));
        assert!(auth.verify_host_and_origin(&headers).is_err());

        headers.insert(header::HOST, HeaderValue::from_static("127.0.0.1:43123"));
        headers.insert(header::ORIGIN, HeaderValue::from_static("http://evil.example"));
        assert!(auth.verify_host_and_origin(&headers).is_err());

        headers.insert(header::ORIGIN, HeaderValue::from_static("http://127.0.0.1:43123"));
        assert!(auth.verify_host_and_origin(&headers).is_ok());
    }

    #[tokio::test]
    async fn vertical_slice_git_lifecycle_and_path_guards() {
        let tmp = std::env::temp_dir().join(format!("sg-clone-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let repo_dir = tmp.join("sample-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();

        assert!(std::process::Command::new("git")
            .arg("-C")
            .arg(&repo_dir)
            .args(["init", "-b", "main"])
            .output()
            .unwrap()
            .status
            .success());
        std::process::Command::new("git")
            .arg("-C")
            .arg(&repo_dir)
            .args(["config", "user.email", "test@example.com"])
            .output()
            .unwrap();
        std::process::Command::new("git")
            .arg("-C")
            .arg(&repo_dir)
            .args(["config", "user.name", "Test User"])
            .output()
            .unwrap();

        assert!(git_engine::resolve_repo_subpath(&repo_dir, "../etc/passwd").is_err());

        std::fs::write(repo_dir.join("hello.txt"), "line1\nline2\nline3\n").unwrap();
        let st = git_engine::get_status(&repo_dir).await.unwrap();
        assert_eq!(st.branch, "main");
        assert_eq!(st.files.len(), 1);
        assert_eq!(st.files[0].worktree_status, "?");

        let diff = git_engine::compute_diff(&repo_dir, "hello.txt", "wt", 0, 50)
            .await
            .unwrap();
        assert!(diff.stub_reason.is_none());
        assert_eq!(diff.total_hunks, 1);

        let mutexes = RepoMutexRegistry::default();
        git_engine::stage_action(&mutexes, &repo_dir, "hello.txt", "stage", None)
            .await
            .unwrap();
        let sha = git_engine::commit(&mutexes, &repo_dir, "Initial commit", false, false, None)
            .await
            .unwrap();
        assert_eq!(sha.len(), 40);

        let graph = git_engine::load_graph_slice(&repo_dir, 0, 50, None, None, true, false)
            .await
            .unwrap();
        assert_eq!(graph.total_rows, 1);
        assert_eq!(graph.rows[0].subject, "Initial commit");

        std::fs::write(repo_dir.join("bin.dat"), b"\x00\x01\x02\x03").unwrap();
        let bin_diff = git_engine::compute_diff(&repo_dir, "bin.dat", "wt", 0, 50)
            .await
            .unwrap();
        assert_eq!(bin_diff.stub_reason.as_deref(), Some("binary_file"));

        std::fs::write(repo_dir.join("min.js"), "a".repeat(5000)).unwrap();
        let min_diff = git_engine::compute_diff(&repo_dir, "min.js", "wt", 0, 50)
            .await
            .unwrap();
        assert_eq!(min_diff.stub_reason.as_deref(), Some("minified_long_lines"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn branches_stashes_blame_and_conflict_solver_work() {
        let tmp = std::env::temp_dir().join(format!("sg-clone-m2-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let repo_dir = tmp.join("repo");
        std::fs::create_dir_all(&repo_dir).unwrap();

        std::process::Command::new("git").arg("-C").arg(&repo_dir).args(["init", "-b", "main"]).output().unwrap();
        std::process::Command::new("git").arg("-C").arg(&repo_dir).args(["config", "user.email", "a@b.c"]).output().unwrap();
        std::process::Command::new("git").arg("-C").arg(&repo_dir).args(["config", "user.name", "Alice"]).output().unwrap();

        let mutexes = RepoMutexRegistry::default();
        std::fs::write(repo_dir.join("app.txt"), "base-1\nbase-2\n").unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "app.txt", "stage", None).await.unwrap();
        let c1 = git_engine::commit(&mutexes, &repo_dir, "base commit", false, false, None).await.unwrap();

        // Discard must not delete a file when git cannot tell whether it is tracked.
        let index = repo_dir.join(".git").join("index");
        let good_index = std::fs::read(&index).unwrap();
        std::fs::write(&index, "broken").unwrap();
        assert!(git_engine::stage_action(&mutexes, &repo_dir, "app.txt", "discard", None).await.is_err());
        assert!(repo_dir.join("app.txt").is_file());
        std::fs::write(&index, good_index).unwrap();
        std::fs::write(repo_dir.join("new.txt"), "untracked").unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "new.txt", "discard", None).await.unwrap();
        assert!(!repo_dir.join("new.txt").exists());

        let details = git_engine::get_commit_details(&repo_dir, &c1).await.unwrap();
        assert_eq!(details.files.len(), 1);
        let blame = git_engine::load_blame_slice(&repo_dir, "app.txt", None, 0, 50).await.unwrap();
        assert_eq!(blame.total_lines, 2);

        git_engine::branch_op(&mutexes, &repo_dir, "create", "feature", None, None, false).await.unwrap();
        std::fs::write(repo_dir.join("app.txt"), "feature-1\nbase-2\n").unwrap();
        git_engine::create_stash(&mutexes, &repo_dir, Some("wip-feature"), None, false, false).await.unwrap();
        let stashes = git_engine::list_stashes(&repo_dir).await.unwrap();
        assert_eq!(stashes.len(), 1);
        git_engine::apply_stash(&mutexes, &repo_dir, 0, "pop", false).await.unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "app.txt", "stage", None).await.unwrap();
        git_engine::commit(&mutexes, &repo_dir, "feature change", false, false, None).await.unwrap();
        git_engine::branch_op(&mutexes, &repo_dir, "create_tag", "v0.1.0", None, None, false).await.unwrap();

        git_engine::branch_op(&mutexes, &repo_dir, "checkout", "main", None, None, false).await.unwrap();
        std::fs::write(repo_dir.join("app.txt"), "main-1\nbase-2\n").unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "app.txt", "stage", None).await.unwrap();
        git_engine::commit(&mutexes, &repo_dir, "main change", false, false, None).await.unwrap();
        let merge_msg = git_engine::branch_op(&mutexes, &repo_dir, "merge", "feature", None, None, false).await.unwrap();
        assert!(merge_msg.contains("CONFLICT"));

        let conflict = git_engine::load_conflict(&repo_dir, "app.txt").await.unwrap();
        assert_eq!(conflict.chunks.len(), 1);
        assert_eq!(conflict.chunks[0].ours_text, "main-1");
        assert_eq!(conflict.chunks[0].theirs_text, "feature-1");

        git_engine::resolve_conflict(&mutexes, &repo_dir, "app.txt", "main-1\nfeature-1\nbase-2\n", true).await.unwrap();
        let st = git_engine::get_status(&repo_dir).await.unwrap();
        assert!(st.files.iter().all(|f| !f.conflicted));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn multi_user_isolation_and_account_deletion() {
        let tmp = std::env::temp_dir().join(format!("sg-iso-{}", uuid::Uuid::new_v4()));
        let db = tmp.join("iso.db");
        let store = Store::open(&db).unwrap();

        let user_a = "user-a";
        let user_b = "user-b";
        store.ensure_user(user_a, "a@example.invalid", "User A").unwrap();
        store.ensure_user(user_b, "b@example.invalid", "User B").unwrap();

        let repo_a = store
            .register_repo(user_a, "/tmp/repo-a", "repo-a", Some("https://github.com/org/a"), "main", None)
            .unwrap();
        store
            .upsert_hosting_account(user_a, "github", "https://github.com", "alice", "pat", "ghp_secret_abc")
            .unwrap();

        let (groups_b, repos_b) = store.list_repos(user_b, None).unwrap();
        assert!(groups_b.is_empty());
        assert!(repos_b.is_empty());
        assert!(store.get_repo(user_b, &repo_a.id).is_err());
        assert!(store.list_hosting_accounts(user_b).unwrap().is_empty());

        let views = store.list_hosting_accounts(user_a).unwrap();
        let json_str = serde_json::to_string(&views).unwrap();
        assert!(!json_str.contains("ghp_secret_abc"));

        store.delete_user_account(user_a).unwrap();
        let (_, repos_a_after) = store.list_repos(user_a, None).unwrap();
        assert!(repos_a_after.is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn stripe_hmac_webhook_signature_and_idempotency() {
        use hmac::{Hmac, Mac};
        use sha2::Sha256;

        let tmp = std::env::temp_dir().join(format!("sg-stripe-{}", uuid::Uuid::new_v4()));
        let db = tmp.join("stripe.db");
        let store = Store::open(&db).unwrap();

        let secret = "whsec_test_secret_123";
        let payload = br#"{"id":"evt_1","type":"checkout.session.completed","data":{"object":{"client_reference_id":"00000000-0000-4000-8000-000000000001","customer":"cus_1","subscription":"sub_1","amount_total":500,"metadata":{"plan_tier":"pro"}}}}"#;
        let ts = "1700000000";
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(ts.as_bytes());
        mac.update(b".");
        mac.update(payload);
        let sig_hex = hex::encode(mac.finalize().into_bytes());
        let header = format!("t={ts},v1={sig_hex}");

        assert!(cloud::verify_stripe_signature(secret, &header, payload));
        assert!(!cloud::verify_stripe_signature("wrong", &header, payload));

        assert!(store.record_webhook_event("stripe", "evt_1", "checkout.session.completed").unwrap());
        assert!(!store.record_webhook_event("stripe", "evt_1", "checkout.session.completed").unwrap());

        let val: serde_json::Value = serde_json::from_slice(payload).unwrap();
        cloud::process_stripe_event(&store, "checkout.session.completed", &val).unwrap();
        let sub = store.get_subscription(store::DEFAULT_USER_ID).unwrap();
        assert_eq!(sub.plan_tier, "pro");
        assert_eq!(sub.status, "active");

        assert_eq!(
            hosting::parse_owner_repo("git@github.com:octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            hosting::parse_codecommit_region(
                "https://git-codecommit.us-east-1.amazonaws.com",
                Some("https://git-codecommit.us-east-1.amazonaws.com/v1/repos/example-repo")
            ),
            "us-east-1"
        );
        assert_eq!(
            hosting::parse_codecommit_repo("https://git-codecommit.us-east-1.amazonaws.com/v1/repos/example-repo"),
            Some("example-repo".to_string())
        );
        let aws_creds = hosting::parse_aws_credentials("AKIATESTKEY123:supersecretkey456").unwrap();
        let auth_hdr = hosting::build_sigv4_auth_header(
            "us-east-1",
            "codecommit.us-east-1.amazonaws.com",
            "ListRepositories",
            "{}",
            &aws_creds,
            "20261218",
            "20261218T000000Z",
        );
        assert!(auth_hdr.starts_with("AWS4-HMAC-SHA256 Credential=AKIATESTKEY123/20261218/us-east-1/codecommit/aws4_request"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn move_detection_interactive_rebase_working_tree_and_worktrees_work() {
        let tmp = std::env::temp_dir().join(format!("sg-gaps-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let repo_dir = tmp.join("repo");
        std::fs::create_dir_all(&repo_dir).unwrap();

        std::process::Command::new("git").arg("-C").arg(&repo_dir).args(["init", "-b", "main"]).output().unwrap();
        std::process::Command::new("git").arg("-C").arg(&repo_dir).args(["config", "user.email", "a@b.c"]).output().unwrap();
        std::process::Command::new("git").arg("-C").arg(&repo_dir).args(["config", "user.name", "Alice"]).output().unwrap();

        let mutexes = RepoMutexRegistry::default();
        let orig = (1..=20).map(|i| format!("line-{i:02}-content")).collect::<Vec<_>>().join("\n") + "\n";
        std::fs::write(repo_dir.join("code.rs"), &orig).unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "code.rs", "stage", None).await.unwrap();
        let c1 = git_engine::commit(&mutexes, &repo_dir, "commit-1", false, false, None).await.unwrap();

        std::fs::write(repo_dir.join("extra1.txt"), "one\n").unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "extra1.txt", "stage", None).await.unwrap();
        let c2 = git_engine::commit(&mutexes, &repo_dir, "commit-2", false, false, None).await.unwrap();

        std::fs::write(repo_dir.join("extra2.txt"), "two\n").unwrap();
        git_engine::stage_action(&mutexes, &repo_dir, "extra2.txt", "stage", None).await.unwrap();
        let c3 = git_engine::commit(&mutexes, &repo_dir, "commit-3", false, false, None).await.unwrap();

        let reb = git_engine::interactive_rebase(
            &mutexes,
            &repo_dir,
            &c1,
            &[
                git_engine::RebaseTodoItem { action: "pick".into(), sha: c2.clone() },
                git_engine::RebaseTodoItem { action: "fixup".into(), sha: c3.clone() },
            ],
        )
        .await
        .unwrap();
        assert_eq!(reb.status, "done");
        let graph = git_engine::load_graph_slice(&repo_dir, 0, 50, None, None, true, false).await.unwrap();
        assert_eq!(graph.total_rows, 2);

        // Verify compact graph collapses linear run and reflog / numstat / image compare work
        let compact = git_engine::load_graph_slice(&repo_dir, 0, 50, None, None, true, true).await.unwrap();
        assert!(compact.total_rows <= graph.total_rows);
        let reflog = git_engine::get_reflog(&repo_dir, 10).await.unwrap();
        assert!(!reflog.is_empty());
        std::fs::write(repo_dir.join("logo.png"), b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR").unwrap();
        let img = git_engine::read_image_compare(&repo_dir, "logo.png", None, "wt").await.unwrap();
        assert!(img.is_image && img.right_data_uri.as_deref().unwrap_or("").starts_with("data:image/png;base64,"));

        let mut lines: Vec<String> = (1..=20).map(|i| format!("line-{i:02}-content")).collect();
        let moved = lines.remove(1);
        lines.insert(17, moved);
        std::fs::write(repo_dir.join("code.rs"), lines.join("\n") + "\n").unwrap();
        let diff = git_engine::compute_diff(&repo_dir, "code.rs", "wt", 0, 50).await.unwrap();
        assert!(diff.hunks.iter().any(|h| h.lines.iter().any(|l| l.moved)));

        let wt_resp = git_engine::list_working_tree(&repo_dir).await.unwrap();
        assert!(wt_resp.files.iter().any(|f| f.path == "code.rs" && f.status == "M"));

        let wt_dest = tmp.join("wt-branch");
        let wts = git_engine::add_worktree(&mutexes, &repo_dir, &wt_dest, "wt-feat").await.unwrap();
        assert_eq!(wts.len(), 2);
        let wts_after = git_engine::remove_worktree(&mutexes, &repo_dir, &wt_dest).await.unwrap();
        assert_eq!(wts_after.len(), 1);

        // Without .gitmodules the slow submodule check is skipped; with it, submodules are listed.
        assert!(wt_resp.submodules.is_empty());
        let lib_dir = tmp.join("lib-repo");
        for args in [
            vec!["clone", "-q", repo_dir.to_str().unwrap(), lib_dir.to_str().unwrap()],
            vec![
                "-C", repo_dir.to_str().unwrap(), "-c", "protocol.file.allow=always",
                "submodule", "add", "-q", lib_dir.to_str().unwrap(), "vendor/lib",
            ],
        ] {
            let out = std::process::Command::new("git").args(&args).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        }
        let with_sub = git_engine::list_working_tree(&repo_dir).await.unwrap();
        assert_eq!(with_sub.submodules.len(), 1);
        assert_eq!(with_sub.submodules[0].path, "vendor/lib");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn sync_follows_upstream_name_and_nameless_actions_run() {
        let tmp = std::env::temp_dir().join(format!("sg-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let git = |dir: &std::path::Path, args: &[&str]| -> String {
            let out = std::process::Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        let setup_user = |dir: &std::path::Path| {
            git(dir, &["config", "user.email", "a@b.c"]);
            git(dir, &["config", "user.name", "Alice"]);
            git(dir, &["config", "pull.rebase", "false"]);
        };
        let (remote, repo, mate) = (tmp.join("remote.git"), tmp.join("repo"), tmp.join("mate"));
        git(&tmp, &["init", "--bare", "-b", "DEVELOPMENT", "remote.git"]);
        git(&tmp, &["init", "-b", "DEVELOPMENT", "repo"]);
        setup_user(&repo);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "base"]);
        git(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
        git(&repo, &["push", "-u", "origin", "DEVELOPMENT"]);
        git(&repo, &["checkout", "-b", "RELEASE", "--track", "origin/DEVELOPMENT"]);

        git(&tmp, &["clone", "remote.git", "mate"]);
        setup_user(&mate);
        std::fs::write(mate.join("mate.txt"), "m\n").unwrap();
        git(&mate, &["add", "-A"]);
        git(&mate, &["commit", "-m", "mate work"]);
        git(&mate, &["push"]);

        let mutexes = RepoMutexRegistry::default();
        git_engine::sync_repo(&mutexes, &repo, "pull", "origin", Some("RELEASE"), false, false).await.unwrap();
        assert!(repo.join("mate.txt").exists());

        std::fs::write(repo.join("b.txt"), "b\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", "release work"]);
        assert_eq!(
            git_engine::different_push_upstream(&repo, "", None).as_deref(),
            Some("origin/DEVELOPMENT")
        );
        git_engine::sync_repo(&mutexes, &repo, "push", "", None, false, false).await.unwrap();
        assert_eq!(git(&remote, &["branch", "--format=%(refname:short)"]), "DEVELOPMENT");
        assert_eq!(git(&remote, &["rev-parse", "DEVELOPMENT"]), git(&repo, &["rev-parse", "HEAD"]));
        assert_eq!(git(&repo, &["rev-parse", "--abbrev-ref", "@{u}"]), "origin/DEVELOPMENT");

        // A branch without an upstream still gets its own remote branch, and an explicit target wins.
        git(&repo, &["checkout", "--no-track", "-b", "topic"]);
        assert!(git_engine::different_push_upstream(&repo, "", None).is_none());
        git_engine::sync_repo(&mutexes, &repo, "push", "origin", Some("topic"), false, false).await.unwrap();
        assert_eq!(git(&repo, &["rev-parse", "--abbrev-ref", "@{u}"]), "origin/topic");
        git_engine::sync_repo(&mutexes, &repo, "push", "origin", Some("topic:other"), false, false).await.unwrap();
        assert_eq!(git(&remote, &["rev-parse", "other"]), git(&repo, &["rev-parse", "HEAD"]));

        for action in ["bisect_start", "bisect_bad", "bisect_reset", "gc", "prune_worktrees"] {
            git_engine::branch_op(&mutexes, &repo, action, "", None, None, false)
                .await
                .unwrap_or_else(|e| panic!("{action}: {e}"));
        }
        std::fs::write(repo.join("junk.txt"), "x").unwrap();
        git_engine::branch_op(&mutexes, &repo, "clean_wt", "", None, None, false).await.unwrap();
        assert!(!repo.join("junk.txt").exists());
        assert!(git_engine::branch_op(&mutexes, &repo, "delete", "", None, None, false).await.is_err());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn repo_settings_save_writes_only_changed_values() {
        let repo = std::env::temp_dir().join(format!("sg-cfg-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&repo).unwrap();
        let git = |args: &[&str]| -> String {
            let out = std::process::Command::new("git").arg("-C").arg(&repo).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        git(&["init"]);
        git(&["config", "user.email", "a@b.c"]);
        git(&["config", "fetch.prune", "true"]);
        let before = git(&["config", "--local", "--list"]);

        let mutexes = RepoMutexRegistry::default();
        let mut cfg = git_engine::get_repo_git_config(&repo).await.unwrap();
        assert_eq!((cfg.user_email.as_str(), cfg.fetch_prune), ("a@b.c", true));
        git_engine::update_repo_git_config(&mutexes, &repo, &cfg).await.unwrap();
        assert_eq!(git(&["config", "--local", "--list"]), before);

        cfg.user_name = "New Name".into();
        cfg.fetch_prune = false;
        cfg.user_email.clear();
        let saved = git_engine::update_repo_git_config(&mutexes, &repo, &cfg).await.unwrap();
        assert_eq!((saved.user_name.as_str(), saved.fetch_prune), ("New Name", false));
        let after = git(&["config", "--local", "--list"]);
        assert!(after.contains("user.name=New Name") && after.contains("fetch.prune=false"));
        assert!(!after.contains("user.email"));

        let _ = std::fs::remove_dir_all(&repo);
    }

    #[test]
    fn normalizes_windows_paths_cleanly() {
        assert_eq!(
            git_engine::normalize_separators_for_platform(
                "C:\\Users\\dev\\projects\\sample/src/app.rs",
                true
            ),
            "C:\\Users\\dev\\projects\\sample\\src\\app.rs"
        );
        assert_eq!(
            git_engine::normalize_separators_for_platform(
                "//server/share/folder/file.txt",
                true
            ),
            "\\\\server\\share\\folder\\file.txt"
        );
        assert_eq!(
            git_engine::normalize_separators_for_platform("/home/dev/repo/a.txt", false),
            "/home/dev/repo/a.txt"
        );
    }

    #[test]
    fn parses_github_release_and_compares_semver() {
        assert!(routes::is_newer_version("1.0.0", "1.0.1"));
        assert!(routes::is_newer_version("1.0.0", "v1.2.0"));
        assert!(!routes::is_newer_version("1.0.0", "v1.0.0"));
        assert!(!routes::is_newer_version("1.2.0", "1.1.9"));

        let sample = serde_json::json!({
            "tag_name": "v1.0.1",
            "html_url": "https://github.com/praveen2git/rsgit/releases/tag/v1.0.1",
            "body": "Bug fixes and faster graph rendering.",
            "published_at": "2026-12-22T00:00:00Z",
            "assets": [
                {
                    "name": "rsgit-win64-portable.zip",
                    "size": 10500000,
                    "digest": "sha256:abcdef123456",
                    "browser_download_url": "https://github.com/praveen2git/rsgit/releases/download/v1.0.1/rsgit-win64-portable.zip"
                }
            ]
        });
        let parsed = routes::parse_github_release("1.0.0", &sample);
        assert!(parsed.update_available);
        assert_eq!(parsed.latest_version, "1.0.1");
        assert_eq!(parsed.asset_name.as_deref(), Some("rsgit-win64-portable.zip"));
        assert_eq!(parsed.sha256.as_deref(), Some("abcdef123456"));
    }
}
