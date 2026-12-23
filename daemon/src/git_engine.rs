use crate::mutex::{retry_on_index_lock, RepoMutexRegistry};
use imara_diff::intern::InternedInput;
use imara_diff::{diff, Algorithm, UnifiedDiffBuilder};
use memchr::memchr;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

const MAX_DIFF_BYTES: usize = 2 * 1024 * 1024; // 2 MB hard cap
const MAX_LINE_BYTES: usize = 4096; // 4 KB single-line minified blob guard
const MAX_ARENA_COMMITS: usize = 100_000;

use std::sync::{OnceLock, RwLock};

static CUSTOM_GIT_BIN: OnceLock<RwLock<String>> = OnceLock::new();

fn git_bin_lock() -> &'static RwLock<String> {
    CUSTOM_GIT_BIN.get_or_init(|| RwLock::new("git".to_string()))
}

pub fn set_git_binary_override(raw: &str) {
    let trimmed = raw.trim();
    let resolved = if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("git") {
        "git".to_string()
    } else if trimmed.eq_ignore_ascii_case("bundled") {
        detect_bundled_git().unwrap_or_else(|| "git".to_string())
    } else {
        trimmed.to_string()
    };
    if let Ok(mut g) = git_bin_lock().write() {
        *g = resolved;
    }
}

fn active_git_binary() -> String {
    git_bin_lock()
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "git".to_string())
}

fn detect_bundled_git() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    for candidate in [
        dir.join("git").join("bin").join("git.exe"),
        dir.join("git").join("cmd").join("git.exe"),
        dir.join("git").join("bin").join("git"),
    ] {
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

/// Spawn `git` without flashing a console window on Windows GUI builds.
fn git_cmd() -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(active_git_binary());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStatusItem {
    pub path: String,
    pub old_path: Option<String>,
    pub worktree_status: String,
    pub index_status: String,
    pub staged: bool,
    pub unstaged: bool,
    pub conflicted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub additions: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deletions: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    pub branch: String,
    pub detached: bool,
    pub ahead: i64,
    pub behind: i64,
    pub tracked_count: usize,
    pub hidden_count: usize,
    pub files: Vec<FileStatusItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: String,
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
    pub moved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moved_from: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub index: usize,
    pub header: String,
    pub old_start: usize,
    pub old_lines: usize,
    pub new_start: usize,
    pub new_lines: usize,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffResponse {
    pub path: String,
    pub scope: String,
    pub stub_reason: Option<String>,
    pub total_hunks: usize,
    pub hunk_offset: usize,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRow {
    pub oid: String,
    pub short_oid: String,
    pub lane: usize,
    pub active_rails: Vec<usize>,
    pub in_rails: Vec<usize>,
    pub out_rails: Vec<usize>,
    pub fork_edges: Vec<(usize, usize)>,
    pub merge_edges: Vec<(usize, usize)>,
    pub refs: Vec<String>,
    pub subject: String,
    pub author: String,
    pub author_email: String,
    pub committer: String,
    pub committer_email: String,
    pub authored_at: i64,
    pub sync_kind: String,
    pub is_head: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compacted_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphSliceResponse {
    pub total_rows: usize,
    pub rows: Vec<GraphRow>,
}

fn clean_display_path(p: PathBuf) -> PathBuf {
    let raw = p.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        p
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedRepo {
    pub path: String,
    pub name: String,
    pub default_branch: String,
    pub remote_url: Option<String>,
}

pub fn scan_repos_in_dir(root_dir: &Path, max_depth: usize) -> Result<Vec<ScannedRepo>, String> {
    let canon_root = clean_display_path(
        std::fs::canonicalize(root_dir)
            .map_err(|_| format!("Directory does not exist: {}", root_dir.display()))?,
    );
    if !canon_root.is_dir() {
        return Err(format!("Path is not a directory: {}", canon_root.display()));
    }

    let depth_limit = max_depth.clamp(1, 8);
    let mut stack = vec![(canon_root, 0usize)];
    let mut seen = HashSet::new();
    let mut found = Vec::new();

    while let Some((dir, depth)) = stack.pop() {
        if dir.join(".git").exists() {
            if let Ok((canon, name, remote_url, default_branch)) = validate_repo_dir(&dir) {
                let path_str = canon.to_string_lossy().to_string();
                if seen.insert(path_str.clone()) {
                    found.push(ScannedRepo {
                        path: path_str,
                        name,
                        default_branch,
                        remote_url,
                    });
                }
            }
            if found.len() >= 500 {
                break;
            }
        }

        if depth >= depth_limit {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_dir() {
                continue;
            }
            let fname = entry.file_name();
            let name = fname.to_string_lossy();
            if name.starts_with('.')
                || matches!(
                    name.as_ref(),
                    "node_modules" | "target" | "vendor" | "dist" | "build" | "__pycache__"
                )
            {
                continue;
            }
            stack.push((entry.path(), depth + 1));
        }
    }

    found.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    Ok(found)
}

pub fn validate_repo_dir(path: &Path) -> Result<(PathBuf, String, Option<String>, String), String> {
    let canonical = clean_display_path(
        std::fs::canonicalize(path)
            .map_err(|_| format!("Directory does not exist: {}", path.display()))?,
    );
    let repo = gix::open(&canonical)
        .map_err(|e| format!("Not a valid Git repository ({}): {e}", canonical.display()))?;

    let name = canonical
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "repository".to_string());

    let default_branch = repo
        .head_name()
        .ok()
        .flatten()
        .map(|n| n.shorten().to_string())
        .unwrap_or_else(|| "HEAD".to_string());

    let remote_url = repo
        .find_default_remote(gix::remote::Direction::Fetch)
        .and_then(|r| r.ok())
        .and_then(|r| r.url(gix::remote::Direction::Fetch).map(|u| u.to_bstring().to_string()));

    Ok((canonical, name, remote_url, default_branch))
}

pub fn resolve_repo_subpath(repo_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel_path);
    if rel.is_absolute() {
        return Err("Absolute paths are not allowed".to_string());
    }
    for comp in rel.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err("Path escapes repository root".to_string()),
        }
    }
    let joined = repo_root.join(rel);
    if joined.exists() {
        let canon_root = std::fs::canonicalize(repo_root).map_err(|e| e.to_string())?;
        let canon_target = std::fs::canonicalize(&joined).map_err(|e| e.to_string())?;
        if !canon_target.starts_with(&canon_root) {
            return Err("Symlink escapes repository root".to_string());
        }
    }
    Ok(joined)
}

pub async fn get_status(repo_root: &Path) -> Result<RepoStatus, String> {
    let root = repo_root.to_path_buf();
    retry_on_index_lock(|| read_status_sync(&root)).await
}

fn read_status_sync(repo_root: &Path) -> Result<RepoStatus, String> {
    // Verify repository opens cleanly with gix
    let _ = gix::open(repo_root).map_err(|e| format!("Failed to open repository: {e}"))?;

    let output = git_cmd()
        .env("GIT_OPTIONAL_LOCKS", "0")
        .arg("-C")
        .arg(repo_root)
        .args(["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"])
        .output()
        .map_err(|e| format!("Failed to run git status: {e}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let mut branch = "HEAD".to_string();
    let mut detached = false;
    let mut ahead = 0i64;
    let mut behind = 0i64;
    let mut files = Vec::new();

    let parts: Vec<&[u8]> = output.stdout.split(|&b| b == 0).collect();
    let mut idx = 0usize;
    while idx < parts.len() {
        let rec = parts[idx];
        idx += 1;
        if rec.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(rec);
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            if rest == "(detached)" {
                detached = true;
                branch = "HEAD (detached)".to_string();
            } else {
                branch = rest.to_string();
            }
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for tok in rest.split_whitespace() {
                if let Some(a) = tok.strip_prefix('+') {
                    ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = tok.strip_prefix('-') {
                    behind = b.parse().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("1 ") {
            let fields: Vec<&str> = rest.splitn(8, ' ').collect();
            if fields.len() == 8 {
                let xy = fields[0].as_bytes();
                let x = xy.first().copied().unwrap_or(b'.') as char;
                let y = xy.get(1).copied().unwrap_or(b'.') as char;
                files.push(FileStatusItem {
                    path: fields[7].to_string(),
                    old_path: None,
                    index_status: if x == '.' { " ".into() } else { x.to_string() },
                    worktree_status: if y == '.' { " ".into() } else { y.to_string() },
                    staged: x != '.',
                    unstaged: y != '.',
                    conflicted: false,
                    additions: None,
                    deletions: None,
                });
            }
        } else if let Some(rest) = line.strip_prefix("2 ") {
            let fields: Vec<&str> = rest.splitn(9, ' ').collect();
            let orig_path = parts.get(idx).map(|p| String::from_utf8_lossy(p).to_string());
            idx += 1;
            if fields.len() == 9 {
                let xy = fields[0].as_bytes();
                let x = xy.first().copied().unwrap_or(b'.') as char;
                let y = xy.get(1).copied().unwrap_or(b'.') as char;
                files.push(FileStatusItem {
                    path: fields[8].to_string(),
                    old_path: orig_path,
                    index_status: if x == '.' { " ".into() } else { x.to_string() },
                    worktree_status: if y == '.' { " ".into() } else { y.to_string() },
                    staged: x != '.',
                    unstaged: y != '.',
                    conflicted: false,
                    additions: None,
                    deletions: None,
                });
            }
        } else if let Some(rest) = line.strip_prefix("u ") {
            let fields: Vec<&str> = rest.splitn(10, ' ').collect();
            if fields.len() == 10 {
                files.push(FileStatusItem {
                    path: fields[9].to_string(),
                    old_path: None,
                    index_status: "U".into(),
                    worktree_status: "U".into(),
                    staged: false,
                    unstaged: true,
                    conflicted: true,
                    additions: None,
                    deletions: None,
                });
            }
        } else if let Some(path) = line.strip_prefix("? ") {
            files.push(FileStatusItem {
                path: path.to_string(),
                old_path: None,
                index_status: " ".into(),
                worktree_status: "?".into(),
                staged: false,
                unstaged: true,
                conflicted: false,
                additions: None,
                deletions: None,
            });
        }
    }

    // Populate per-file +/- line counts using git diff --numstat (unstaged + staged) and untracked line counts
    let mut numstats = HashMap::<String, (usize, usize)>::new();
    for args in [
        vec!["diff", "--numstat"],
        vec!["diff", "--cached", "--numstat"],
    ] {
        if let Ok(out) = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(repo_root)
            .args(&args)
            .output()
        {
            if out.status.success() {
                for (p, (a, d)) in parse_numstat_output(&String::from_utf8_lossy(&out.stdout)) {
                    let entry = numstats.entry(p).or_insert((0, 0));
                    entry.0 += a;
                    entry.1 += d;
                }
            }
        }
    }
    for item in &mut files {
        if let Some((a, d)) = numstats.get(&item.path) {
            item.additions = Some(*a);
            item.deletions = Some(*d);
        } else if item.worktree_status == "?" {
            if let Ok(abs) = resolve_repo_subpath(repo_root, &item.path) {
                if let Ok(meta) = std::fs::metadata(&abs) {
                    if meta.is_file() && meta.len() <= 512 * 1024 {
                        if let Ok(bytes) = std::fs::read(&abs) {
                            if memchr(0, &bytes[..bytes.len().min(4096)]).is_none() {
                                let lines = bytes.split(|&b| b == b'\n').filter(|l| !l.is_empty()).count();
                                item.additions = Some(lines);
                                item.deletions = Some(0);
                            }
                        }
                    }
                }
            }
        }
    }

    let ls_out = git_cmd()
        .env("GIT_OPTIONAL_LOCKS", "0")
        .arg("-C")
        .arg(repo_root)
        .args(["ls-files", "-z"])
        .output();
    let tracked_count = match ls_out {
        Ok(out) if out.status.success() => out
            .stdout
            .split(|&b| b == 0)
            .filter(|s| !s.is_empty())
            .count(),
        _ => 0,
    };
    let changed_tracked = files.iter().filter(|f| f.worktree_status != "?").count();
    let hidden_count = tracked_count.saturating_sub(changed_tracked);

    Ok(RepoStatus {
        branch,
        detached,
        ahead,
        behind,
        tracked_count,
        hidden_count,
        files,
    })
}

pub fn read_live_head_branch(repo_root: &Path) -> Option<String> {
    let repo = gix::open(repo_root).ok()?;
    let head = repo.head_name().ok().flatten()?;
    Some(head.shorten().to_string())
}

fn read_git_object_bytes(repo_root: &Path, spec: &str) -> Result<Option<Vec<u8>>, String> {
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["cat-file", "-s", spec])
        .output()
        .map_err(|e| e.to_string())?;

    if !out.status.success() {
        return Ok(None);
    }
    let size: usize = String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse()
        .unwrap_or(0);
    if size > MAX_DIFF_BYTES {
        return Err("size_limit_2mb".to_string());
    }

    let content = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["cat-file", "-p", spec])
        .output()
        .map_err(|e| e.to_string())?;

    if !content.status.success() {
        return Ok(None);
    }
    Ok(Some(content.stdout))
}

fn check_blob_guard(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() > MAX_DIFF_BYTES {
        return Some("size_limit_2mb");
    }
    let probe = &bytes[..bytes.len().min(8192)];
    if memchr(0, probe).is_some() {
        return Some("binary_file");
    }
    if bytes.split(|&b| b == b'\n').any(|line| line.len() > MAX_LINE_BYTES) {
        return Some("minified_long_lines");
    }
    None
}

pub async fn compute_diff(
    repo_root: &Path,
    rel_path: &str,
    scope: &str,
    hunk_offset: usize,
    hunk_limit: usize,
) -> Result<DiffResponse, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    let scope_owned = scope.to_string();

    retry_on_index_lock(move || {
        compute_diff_sync(&root, &rel, &scope_owned, hunk_offset, hunk_limit)
    })
    .await
}

fn diff_bytes_to_response(
    old_bytes_res: Result<Option<Vec<u8>>, String>,
    new_bytes_res: Result<Option<Vec<u8>>, String>,
    rel_path: &str,
    scope: &str,
    hunk_offset: usize,
    hunk_limit: usize,
) -> DiffResponse {
    let old_bytes = match old_bytes_res {
        Ok(b) => b.unwrap_or_default(),
        Err(stub) => {
            return DiffResponse {
                path: rel_path.to_string(),
                scope: scope.to_string(),
                stub_reason: Some(stub),
                total_hunks: 0,
                hunk_offset: 0,
                hunks: vec![],
            };
        }
    };
    let new_bytes = match new_bytes_res {
        Ok(b) => b.unwrap_or_default(),
        Err(stub) => {
            return DiffResponse {
                path: rel_path.to_string(),
                scope: scope.to_string(),
                stub_reason: Some(stub),
                total_hunks: 0,
                hunk_offset: 0,
                hunks: vec![],
            };
        }
    };

    if let Some(reason) = check_blob_guard(&old_bytes).or_else(|| check_blob_guard(&new_bytes)) {
        return DiffResponse {
            path: rel_path.to_string(),
            scope: scope.to_string(),
            stub_reason: Some(reason.to_string()),
            total_hunks: 0,
            hunk_offset: 0,
            hunks: vec![],
        };
    }

    let old_str = String::from_utf8_lossy(&old_bytes);
    let new_str = String::from_utf8_lossy(&new_bytes);
    let input = InternedInput::new(old_str.as_ref(), new_str.as_ref());
    let unified = diff(Algorithm::Histogram, &input, UnifiedDiffBuilder::new(&input));

    let mut parsed = parse_unified_hunks(&unified);
    annotate_moved_blocks(&mut parsed);
    let total_hunks = parsed.len();
    let end = (hunk_offset + hunk_limit.clamp(1, 200)).min(total_hunks);
    let slice = if hunk_offset < total_hunks {
        parsed[hunk_offset..end].to_vec()
    } else {
        vec![]
    };

    DiffResponse {
        path: rel_path.to_string(),
        scope: scope.to_string(),
        stub_reason: None,
        total_hunks,
        hunk_offset,
        hunks: slice,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCompareResponse {
    pub path: String,
    pub left_label: String,
    pub right_label: String,
    pub stub_reason: Option<String>,
    pub left_text: String,
    pub right_text: String,
}

fn read_worktree_file_bytes(repo_root: &Path, rel_path: &str) -> Result<Option<Vec<u8>>, String> {
    let target = resolve_repo_subpath(repo_root, rel_path)?;
    if !target.is_file() {
        return Ok(None);
    }
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    if meta.len() as usize > MAX_DIFF_BYTES {
        return Err("size_limit_2mb".to_string());
    }
    Ok(Some(std::fs::read(&target).map_err(|e| e.to_string())?))
}

pub async fn compute_file_compare(
    repo_root: &Path,
    rel_path: &str,
    sha: Option<&str>,
    scope: &str,
) -> Result<FileCompareResponse, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    let sha_opt = sha.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let scope_s = scope.to_string();
    resolve_repo_subpath(&root, &rel)?;

    tokio::task::spawn_blocking(move || {
        let (left_label, right_label, old_res, new_res) = if let Some(commit_sha) = sha_opt {
            let parent_rev = git_cmd()
                .arg("-C")
                .arg(&root)
                .args(["rev-parse", "--verify", &format!("{commit_sha}^")])
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
            let old_res = match &parent_rev {
                Some(p) => read_git_object_bytes(&root, &format!("{p}:{rel}")),
                None => Ok(None),
            };
            let new_res = read_git_object_bytes(&root, &format!("{commit_sha}:{rel}"));
            let p_short = parent_rev
                .as_deref()
                .map(|s| &s[..7.min(s.len())])
                .unwrap_or("Empty");
            let c_short = &commit_sha[..7.min(commit_sha.len())];
            (p_short.to_string(), c_short.to_string(), old_res, new_res)
        } else if scope_s == "index" {
            (
                "HEAD".to_string(),
                "Index (Staged)".to_string(),
                read_git_object_bytes(&root, &format!("HEAD:{rel}")),
                read_git_object_bytes(&root, &format!(":0:{rel}")),
            )
        } else {
            let head_obj = read_git_object_bytes(&root, &format!("HEAD:{rel}"));
            let (left_lbl, left_res) = match head_obj {
                Ok(None) => ("Index".to_string(), read_git_object_bytes(&root, &format!(":0:{rel}"))),
                other => ("HEAD".to_string(), other),
            };
            (
                left_lbl,
                "Working Tree".to_string(),
                left_res,
                read_worktree_file_bytes(&root, &rel),
            )
        };

        let old_bytes = match old_res {
            Ok(b) => b.unwrap_or_default(),
            Err(stub) => {
                return Ok(FileCompareResponse {
                    path: rel,
                    left_label,
                    right_label,
                    stub_reason: Some(stub),
                    left_text: String::new(),
                    right_text: String::new(),
                });
            }
        };
        let new_bytes = match new_res {
            Ok(b) => b.unwrap_or_default(),
            Err(stub) => {
                return Ok(FileCompareResponse {
                    path: rel,
                    left_label,
                    right_label,
                    stub_reason: Some(stub),
                    left_text: String::new(),
                    right_text: String::new(),
                });
            }
        };

        if let Some(reason) = check_blob_guard(&old_bytes).or_else(|| check_blob_guard(&new_bytes)) {
            return Ok(FileCompareResponse {
                path: rel,
                left_label,
                right_label,
                stub_reason: Some(reason.to_string()),
                left_text: String::new(),
                right_text: String::new(),
            });
        }

        Ok(FileCompareResponse {
            path: rel,
            left_label,
            right_label,
            stub_reason: None,
            left_text: String::from_utf8_lossy(&old_bytes).to_string(),
            right_text: String::from_utf8_lossy(&new_bytes).to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn compute_commit_file_diff(
    repo_root: &Path,
    sha: &str,
    rel_path: &str,
    hunk_offset: usize,
    hunk_limit: usize,
) -> Result<DiffResponse, String> {
    let root = repo_root.to_path_buf();
    let sha_s = sha.trim().to_string();
    let rel = rel_path.to_string();
    resolve_repo_subpath(&root, &rel)?;
    tokio::task::spawn_blocking(move || {
        let parent_rev = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["rev-parse", "--verify", &format!("{sha_s}^")])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
        let old_res = match parent_rev {
            Some(p) => read_git_object_bytes(&root, &format!("{p}:{rel}")),
            None => Ok(None),
        };
        let new_res = read_git_object_bytes(&root, &format!("{sha_s}:{rel}"));
        let mut resp = diff_bytes_to_response(
            old_res,
            new_res,
            &rel,
            "commit",
            hunk_offset,
            hunk_limit,
        );
        if resp.stub_reason.is_none() && !resp.hunks.is_empty() {
            annotate_cross_file_moves(&root, &sha_s, &rel, &mut resp.hunks);
        }
        Ok(resp)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn compute_diff_sync(
    repo_root: &Path,
    rel_path: &str,
    scope: &str,
    hunk_offset: usize,
    hunk_limit: usize,
) -> Result<DiffResponse, String> {
    let target = resolve_repo_subpath(repo_root, rel_path)?;

    let (old_bytes_res, new_bytes_res) = if scope == "index" {
        (
            read_git_object_bytes(repo_root, &format!("HEAD:{rel_path}")),
            read_git_object_bytes(repo_root, &format!(":0:{rel_path}")),
        )
    } else {
        let wt_res = if target.is_file() {
            let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
            if meta.len() as usize > MAX_DIFF_BYTES {
                Err("size_limit_2mb".to_string())
            } else {
                Ok(Some(std::fs::read(&target).map_err(|e| e.to_string())?))
            }
        } else {
            Ok(None)
        };
        (
            read_git_object_bytes(repo_root, &format!(":0:{rel_path}")),
            wt_res,
        )
    };

    Ok(diff_bytes_to_response(
        old_bytes_res,
        new_bytes_res,
        rel_path,
        scope,
        hunk_offset,
        hunk_limit,
    ))
}

fn parse_unified_hunks(unified: &str) -> Vec<DiffHunk> {
    let mut hunks = Vec::new();
    let mut current: Option<DiffHunk> = None;
    let mut old_cur = 0usize;
    let mut new_cur = 0usize;

    for raw_line in unified.lines() {
        if raw_line.starts_with("@@ ") {
            if let Some(h) = current.take() {
                hunks.push(h);
            }
            let (old_s, old_c, new_s, new_c) = parse_hunk_header(raw_line);
            old_cur = old_s;
            new_cur = new_s;
            current = Some(DiffHunk {
                index: hunks.len(),
                header: raw_line.to_string(),
                old_start: old_s,
                old_lines: old_c,
                new_start: new_s,
                new_lines: new_c,
                lines: Vec::new(),
            });
            continue;
        }
        if let Some(h) = current.as_mut() {
            if let Some(text) = raw_line.strip_prefix('+') {
                h.lines.push(DiffLine {
                    kind: "add".to_string(),
                    old_line: None,
                    new_line: Some(new_cur),
                    text: text.to_string(),
                    moved: false,
                    moved_from: None,
                });
                new_cur += 1;
            } else if let Some(text) = raw_line.strip_prefix('-') {
                h.lines.push(DiffLine {
                    kind: "del".to_string(),
                    old_line: Some(old_cur),
                    new_line: None,
                    text: text.to_string(),
                    moved: false,
                    moved_from: None,
                });
                old_cur += 1;
            } else {
                let text = raw_line.strip_prefix(' ').unwrap_or(raw_line);
                h.lines.push(DiffLine {
                    kind: "context".to_string(),
                    old_line: Some(old_cur),
                    new_line: Some(new_cur),
                    text: text.to_string(),
                    moved: false,
                    moved_from: None,
                });
                old_cur += 1;
                new_cur += 1;
            }
        }
    }
    if let Some(h) = current {
        hunks.push(h);
    }
    hunks
}

fn parse_hunk_header(hdr: &str) -> (usize, usize, usize, usize) {
    // @@ -old_s,old_c +new_s,new_c @@
    let parts: Vec<&str> = hdr.split_whitespace().collect();
    let parse_range = |tok: Option<&&str>| -> (usize, usize) {
        let s = tok.unwrap_or(&"1,1").trim_start_matches(['-', '+']);
        if let Some((a, b)) = s.split_once(',') {
            (a.parse().unwrap_or(1), b.parse().unwrap_or(1))
        } else {
            (s.parse().unwrap_or(1), 1)
        }
    };
    let (os, oc) = parse_range(parts.get(1));
    let (ns, nc) = parse_range(parts.get(2));
    (os, oc, ns, nc)
}

pub async fn stage_action(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    rel_path: &str,
    action: &str,
    patch: Option<&str>,
) -> Result<(), String> {
    if action != "stage_all" && action != "unstage_all" {
        let _target = resolve_repo_subpath(repo_root, rel_path)?;
    }
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    if let Some(patch_text) = patch {
        let mut args = vec!["apply", "--unidiff-zero"];
        match action {
            "stage" => args.push("--cached"),
            "unstage" => {
                args.push("--cached");
                args.push("--reverse");
            }
            "discard" => args.push("--reverse"),
            _ => return Err("Unsupported patch action".to_string()),
        }
        args.push("-");

        let mut child = git_cmd()
            .arg("-C")
            .arg(repo_root)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(patch_text.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }
        return Ok(());
    }

    let out = match action {
        "stage" => git_cmd()
            .arg("-C")
            .arg(repo_root)
            .args(["add", "--", rel_path])
            .output(),
        "stage_all" => git_cmd()
            .arg("-C")
            .arg(repo_root)
            .args(["add", "-A"])
            .output(),
        "unstage" => git_cmd()
            .arg("-C")
            .arg(repo_root)
            .args(["reset", "-q", "HEAD", "--", rel_path])
            .output(),
        "unstage_all" => {
            let has_head = git_cmd()
                .arg("-C")
                .arg(repo_root)
                .args(["rev-parse", "--verify", "HEAD"])
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if has_head {
                git_cmd()
                    .arg("-C")
                    .arg(repo_root)
                    .args(["reset", "-q", "HEAD"])
                    .output()
            } else {
                git_cmd()
                    .arg("-C")
                    .arg(repo_root)
                    .args(["rm", "--cached", "-r", "-q", "--", "."])
                    .output()
            }
        }
        "discard" => {
            let check = git_cmd()
                .arg("-C")
                .arg(repo_root)
                .args(["ls-files", "--error-unmatch", "--", rel_path])
                .output()
                .map_err(|e| e.to_string())?;
            // Exit code 1 means untracked. Any other failure must not delete the file.
            if !matches!(check.status.code(), Some(0 | 1)) {
                return Err(String::from_utf8_lossy(&check.stderr).to_string());
            }
            if check.status.success() {
                git_cmd()
                    .arg("-C")
                    .arg(repo_root)
                    .args(["checkout", "--", rel_path])
                    .output()
            } else {
                let p = resolve_repo_subpath(repo_root, rel_path)?;
                if p.is_file() {
                    std::fs::remove_file(&p).map_err(|e| e.to_string())?;
                }
                return Ok(());
            }
        }
        _ => return Err("Unsupported stage action".to_string()),
    }
    .map_err(|e| e.to_string())?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    Ok(())
}

pub async fn commit(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    message: &str,
    amend: bool,
    sign_off: bool,
    file_paths: Option<&[String]>,
) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("Commit message cannot be empty".to_string());
    }
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let mut cmd = git_cmd();
    cmd.arg("-C").arg(repo_root).arg("commit").arg("-m").arg(trimmed);
    if amend {
        cmd.arg("--amend");
    }
    if sign_off {
        cmd.arg("--signoff");
    }
    if let Some(paths) = file_paths {
        if !paths.is_empty() {
            for p in paths {
                let _ = resolve_repo_subpath(repo_root, p)?;
            }
            cmd.arg("--");
            cmd.args(paths);
        }
    }

    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).to_string();
        return Err(if stderr.trim().is_empty() { stdout } else { stderr });
    }

    let repo = gix::open(repo_root).map_err(|e| e.to_string())?;
    let head = repo
        .head_id()
        .map_err(|e| e.to_string())?
        .to_hex()
        .to_string();
    Ok(head)
}

pub async fn clone_repo(
    remote_url: &str,
    dest_path: &Path,
    recursive: bool,
) -> Result<PathBuf, String> {
    let url = remote_url.trim();
    if url.is_empty() {
        return Err("Remote URL cannot be empty".to_string());
    }
    if dest_path.exists() {
        let empty = std::fs::read_dir(dest_path)
            .map(|mut d| d.next().is_none())
            .unwrap_or(false);
        if !empty {
            return Err("Destination path already exists and is not empty".to_string());
        }
    }

    let url_owned = url.to_string();
    let dest_owned = dest_path.to_path_buf();

    let output = tokio::task::spawn_blocking(move || {
        let mut cmd = git_cmd();
        cmd.arg("clone");
        if recursive {
            cmd.arg("--recursive");
        }
        cmd.arg(&url_owned).arg(&dest_owned);
        cmd.output()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("Failed to start git clone: {e}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    std::fs::canonicalize(dest_path).map_err(|e| e.to_string())
}

/// Computes pre-calculated graph rail geometry in Rust over up to 100k commits
/// and streams only the requested `offset..offset+limit` slice to the UI.
pub async fn load_graph_slice(
    repo_root: &Path,
    offset: usize,
    limit: usize,
    query: Option<String>,
    branch: Option<String>,
    include_incoming: bool,
    compact: bool,
) -> Result<GraphSliceResponse, String> {
    let root = repo_root.to_path_buf();
    let clamped_limit = limit.clamp(1, 500);
    tokio::task::spawn_blocking(move || {
        compute_graph_slice_sync(
            &root,
            offset,
            clamped_limit,
            query.as_deref(),
            branch.as_deref(),
            include_incoming,
            compact,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn compute_graph_slice_sync(
    repo_root: &Path,
    offset: usize,
    limit: usize,
    query: Option<&str>,
    branch: Option<&str>,
    include_incoming: bool,
    compact: bool,
) -> Result<GraphSliceResponse, String> {
    let repo = gix::open(repo_root).map_err(|e| e.to_string())?;
    let mut tips: Vec<gix::ObjectId> = Vec::new();
    let mut ref_labels: HashMap<gix::ObjectId, Vec<String>> = HashMap::new();

    let head_oid_opt = repo.head_id().ok().map(|id| id.detach());
    let head_branch_opt = repo
        .head_name()
        .ok()
        .flatten()
        .map(|n| n.shorten().to_string());

    let upstream_ref = git_cmd()
        .env("GIT_OPTIONAL_LOCKS", "0")
        .arg("-C")
        .arg(repo_root)
        .args(["rev-parse", "--abbrev-ref", "@{u}"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            head_branch_opt.as_deref().and_then(|hb| {
                let candidate = format!("refs/remotes/origin/{hb}");
                let exists = git_cmd()
                    .env("GIT_OPTIONAL_LOCKS", "0")
                    .arg("-C")
                    .arg(repo_root)
                    .args(["rev-parse", "--verify", &candidate])
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false);
                if exists {
                    Some(format!("origin/{hb}"))
                } else {
                    None
                }
            })
        });

    let branch_mode = branch.map(str::trim).filter(|s| !s.is_empty());
    let show_all_branches = matches!(branch_mode, Some("__ALL__"));
    let multi_refs: Vec<&str> = match branch_mode {
        Some(m) if !show_all_branches && !matches!(m, "HEAD") && m.contains(',') => m
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect(),
        _ => Vec::new(),
    };
    let specific_branch = if show_all_branches || matches!(branch_mode, Some("HEAD")) || !multi_refs.is_empty() {
        None
    } else {
        branch_mode
    };

    if let Ok(refs) = repo.references() {
        if let Ok(all) = refs.all() {
            for r in all.flatten() {
                let short = r.name().shorten().to_string();
                let full = r.name().as_bstr().to_string();
                if full.ends_with("/HEAD") {
                    continue;
                }
                if let Some(id) = r.try_id() {
                    let oid = id.detach();
                    if !full.starts_with("refs/stash") {
                        ref_labels.entry(oid).or_default().push(short.clone());
                    }
                    if !multi_refs.is_empty() {
                        if multi_refs.iter().any(|&b| b == short || b == full) {
                            tips.push(oid);
                        }
                    } else if let Some(b) = specific_branch {
                        if short == b || full == b {
                            tips.push(oid);
                        }
                    } else if show_all_branches {
                        if full.starts_with("refs/heads/")
                            || (include_incoming && full.starts_with("refs/remotes/"))
                        {
                            tips.push(oid);
                        }
                    } else if include_incoming {
                        if let Some(ref up) = upstream_ref {
                            if short == *up || full == format!("refs/remotes/{up}") {
                                tips.push(oid);
                            }
                        }
                    }
                }
            }
        }
    }

    // Resolve any checked stash@{N} / HEAD / raw OIDs passed in multi_refs or specific_branch
    for candidate in multi_refs
        .iter()
        .copied()
        .chain(specific_branch.into_iter())
    {
        if candidate == "HEAD" {
            if let Some(head_id) = head_oid_opt {
                if !tips.contains(&head_id) {
                    tips.push(head_id);
                }
            }
        } else if candidate.starts_with("stash@{") || candidate.len() >= 7 {
            if let Ok(out) = git_cmd()
                .env("GIT_OPTIONAL_LOCKS", "0")
                .arg("-C")
                .arg(repo_root)
                .args(["rev-parse", "--verify", candidate])
                .output()
            {
                if out.status.success() {
                    let hex = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if let Ok(parsed) = gix::ObjectId::from_hex(hex.as_bytes()) {
                        if !tips.contains(&parsed) {
                            tips.push(parsed);
                        }
                    }
                }
            }
        }
    }

    if !show_all_branches && specific_branch.is_none() && multi_refs.is_empty() {
        if let Some(head_id) = head_oid_opt {
            if !tips.contains(&head_id) {
                tips.insert(0, head_id);
            }
        }
    }

    if tips.is_empty() {
        if let Some(head_id) = head_oid_opt {
            tips.push(head_id);
        } else {
            return Ok(GraphSliceResponse {
                total_rows: 0,
                rows: vec![],
            });
        }
    }

    let rev_list_set = |range: &str| -> HashSet<String> {
        git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(repo_root)
            .args(["rev-list", range])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect()
            })
            .unwrap_or_default()
    };

    let (incoming_set, outgoing_set) = match upstream_ref.as_deref() {
        Some(up) => (
            rev_list_set(&format!("HEAD..{up}")),
            rev_list_set(&format!("{up}..HEAD")),
        ),
        None => (HashSet::new(), HashSet::new()),
    };

    let walk = repo
        .rev_walk(tips)
        .sorting(gix::revision::walk::Sorting::ByCommitTime(Default::default()))
        .all()
        .map_err(|e| e.to_string())?;

    let q_lower = query
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let mut raw_commits = Vec::new();
    for info in walk.take(MAX_ARENA_COMMITS) {
        let Ok(info) = info else { continue };
        let Ok(commit) = repo.find_commit(info.id) else {
            continue;
        };
        let parent_oids: Vec<gix::ObjectId> = info.parent_ids().map(|id| id.detach()).collect();
        let summary = commit
            .message()
            .map(|m| m.summary().to_string())
            .unwrap_or_default();
        let (author, author_email, author_sec) = commit
            .author()
            .map(|a| (a.name.to_string(), a.email.to_string(), Some(a.time.seconds)))
            .unwrap_or_else(|_| ("unknown".to_string(), String::new(), None));
        let (committer, committer_email) = commit
            .committer()
            .map(|c| (c.name.to_string(), c.email.to_string()))
            .unwrap_or_else(|_| (author.clone(), author_email.clone()));
        let authored_at = author_sec
            .or_else(|| commit.time().ok().map(|t| t.seconds))
            .unwrap_or(0);

        raw_commits.push((
            info.id,
            parent_oids,
            summary,
            author,
            author_email,
            committer,
            committer_email,
            authored_at,
        ));
    }

    let mut rails: Vec<Option<gix::ObjectId>> = Vec::new();
    let mut laid_out: Vec<GraphRow> = Vec::with_capacity(raw_commits.len());

    for (
        oid,
        parents,
        subject,
        author,
        author_email,
        committer,
        committer_email,
        authored_at,
    ) in raw_commits
    {
        // Rails entering the top edge of this row (y = 0) before assigning parents.
        let in_rails: Vec<usize> = rails
            .iter()
            .enumerate()
            .filter_map(|(i, r)| if r.is_some() { Some(i) } else { None })
            .collect();

        let matching_slots: Vec<usize> = rails
            .iter()
            .enumerate()
            .filter_map(|(i, r)| if *r == Some(oid) { Some(i) } else { None })
            .collect();

        let mut fork_edges = Vec::new();
        let lane = if let Some(&primary) = matching_slots.first() {
            for &extra in matching_slots.iter().skip(1) {
                fork_edges.push((extra, primary));
                rails[extra] = None;
            }
            primary
        } else if let Some(empty) = rails.iter().position(|r| r.is_none()) {
            rails[empty] = Some(oid);
            empty
        } else {
            rails.push(Some(oid));
            rails.len() - 1
        };

        let mut merge_edges = Vec::new();
        if let Some(first_parent) = parents.first().copied() {
            if let Some(existing) = rails
                .iter()
                .enumerate()
                .position(|(i, r)| i != lane && *r == Some(first_parent))
            {
                // Branch converges into an existing lane below this commit.
                rails[lane] = None;
                merge_edges.push((lane, existing));
            } else {
                rails[lane] = Some(first_parent);
            }

            for p in parents.iter().skip(1).copied() {
                let target_lane = if let Some(pos) = rails.iter().position(|r| *r == Some(p)) {
                    pos
                } else if let Some(empty) = rails.iter().position(|r| r.is_none()) {
                    rails[empty] = Some(p);
                    empty
                } else {
                    rails.push(Some(p));
                    rails.len() - 1
                };
                merge_edges.push((lane, target_lane));
            }
        } else {
            rails[lane] = None;
        }

        let refs = ref_labels.remove(&oid).unwrap_or_default();
        if let Some(ref term) = q_lower {
            let hex = oid.to_hex().to_string();
            let matches = subject.to_lowercase().contains(term)
                || author.to_lowercase().contains(term)
                || hex.starts_with(term)
                || refs.iter().any(|r| r.to_lowercase().contains(term));
            if !matches {
                continue;
            }
        }

        let out_rails: Vec<usize> = rails
            .iter()
            .enumerate()
            .filter_map(|(i, r)| if r.is_some() { Some(i) } else { None })
            .collect();
        let active_rails = out_rails.clone();
        let hex = oid.to_hex().to_string();
        let short_oid = hex[..7.min(hex.len())].to_string();
        let sync_kind = if incoming_set.contains(&hex) {
            "incoming".to_string()
        } else if outgoing_set.contains(&hex) {
            "outgoing".to_string()
        } else {
            "shared".to_string()
        };
        let is_head = head_oid_opt == Some(oid);
        laid_out.push(GraphRow {
            oid: hex,
            short_oid,
            lane,
            active_rails,
            in_rails,
            out_rails,
            fork_edges,
            merge_edges,
            refs,
            subject,
            author,
            author_email,
            committer,
            committer_email,
            authored_at,
            sync_kind,
            is_head,
            compacted_count: None,
        });
    }

    if compact && laid_out.len() > 2 {
        let mut compacted: Vec<GraphRow> = Vec::with_capacity(laid_out.len());
        let is_collapsible = |r: &GraphRow| {
            r.refs.is_empty()
                && !r.is_head
                && r.fork_edges.is_empty()
                && r.merge_edges.is_empty()
                && r.sync_kind == "shared"
        };
        let mut i = 0usize;
        while i < laid_out.len() {
            let row = laid_out[i].clone();
            if is_collapsible(&row) {
                let lane = row.lane;
                let mut j = i + 1;
                while j < laid_out.len() && laid_out[j].lane == lane && is_collapsible(&laid_out[j]) {
                    j += 1;
                }
                let run_len = j - i;
                if run_len >= 2 {
                    let mut rep = row;
                    rep.compacted_count = Some(run_len);
                    compacted.push(rep);
                    i = j;
                    continue;
                }
            }
            compacted.push(row);
            i += 1;
        }
        laid_out = compacted;
    }

    let total_rows = laid_out.len();
    let end = (offset + limit).min(total_rows);
    let rows = if offset < total_rows {
        laid_out[offset..end].to_vec()
    } else {
        vec![]
    };

    Ok(GraphSliceResponse { total_rows, rows })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileEntry {
    pub status: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub additions: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deletions: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetails {
    pub oid: String,
    pub short_oid: String,
    pub author_name: String,
    pub author_email: String,
    pub authored_at: i64,
    pub message: String,
    pub parents: Vec<String>,
    pub children: Vec<String>,
    pub branches: Vec<String>,
    pub files: Vec<CommitFileEntry>,
}

pub async fn get_commit_details(repo_root: &Path, sha: &str) -> Result<CommitDetails, String> {
    let root = repo_root.to_path_buf();
    let sha_s = sha.trim().to_string();
    tokio::task::spawn_blocking(move || {
        let out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args([
                "show",
                "--name-status",
                "--format=%H%x00%h%x00%an%x00%ae%x00%at%x00%P%x00%B%x00",
                &sha_s,
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let parts: Vec<&str> = text.split('\0').collect();
        if parts.len() < 7 {
            return Err("Failed to parse commit details".to_string());
        }
        let oid = parts[0].trim().to_string();
        let short_oid = parts[1].trim().to_string();
        let author_name = parts[2].to_string();
        let author_email = parts[3].to_string();
        let authored_at = parts[4].trim().parse::<i64>().unwrap_or(0);
        let parents = parts[5]
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        let message = parts[6].trim_end().to_string();
        let numstat_out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["show", "--numstat", "--format=", &sha_s])
            .output()
            .ok();
        let numstats = numstat_out
            .filter(|o| o.status.success())
            .map(|o| parse_numstat_output(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();

        let files_raw = parts.get(7).copied().unwrap_or("");
        let files = files_raw
            .lines()
            .filter_map(|line| {
                let mut cols = line.splitn(2, '\t');
                let status = cols.next()?.trim();
                let path = cols.next()?.trim();
                if status.is_empty() || path.is_empty() {
                    return None;
                }
                let stats = numstats.get(path).copied();
                Some(CommitFileEntry {
                    status: status.to_string(),
                    path: path.to_string(),
                    additions: stats.map(|s| s.0),
                    deletions: stats.map(|s| s.1),
                })
            })
            .collect();

        let br_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["branch", "-a", "--contains", &oid, "--format=%(refname:short)"])
            .output()
            .ok();
        let branches = br_out
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty() && !s.starts_with("(HEAD"))
                    .collect()
            })
            .unwrap_or_default();

        let child_out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["rev-list", "--all", "--children"])
            .output()
            .ok();
        let children = child_out
            .filter(|o| o.status.success())
            .and_then(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .find(|l| l.starts_with(&oid))
                    .map(|line| {
                        line.split_whitespace()
                            .skip(1)
                            .map(|s| s.to_string())
                            .collect::<Vec<_>>()
                    })
            })
            .unwrap_or_default();

        Ok(CommitDetails {
            oid,
            short_oid,
            author_name,
            author_email,
            authored_at,
            message,
            parents,
            children,
            branches,
            files,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub is_head: bool,
    pub upstream: Option<String>,
    pub ahead: i64,
    pub behind: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefsSummary {
    pub local_branches: Vec<BranchInfo>,
    pub remote_branches: Vec<String>,
    pub tags: Vec<String>,
    pub other_refs: Vec<String>,
    pub remotes: Vec<String>,
    pub remote_urls: BTreeMap<String, String>,
    pub merge_state: String,
    pub bisect_active: bool,
}

pub fn detect_merge_state(repo_root: &Path) -> String {
    let git_dir = repo_root.join(".git");
    if git_dir.join("MERGE_HEAD").exists() {
        return "merge".to_string();
    }
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        return "rebase".to_string();
    }
    if git_dir.join("CHERRY_PICK_HEAD").exists() {
        return "cherry-pick".to_string();
    }
    "none".to_string()
}

pub async fn list_refs(repo_root: &Path) -> Result<RefsSummary, String> {
    let root = repo_root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let mut local_branches = Vec::new();
        let br_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args([
                "for-each-ref",
                "--format=%(HEAD)%00%(refname:short)%00%(upstream:short)%00%(upstream:track)",
                "refs/heads",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if br_out.status.success() {
            for line in String::from_utf8_lossy(&br_out.stdout).lines() {
                let cols: Vec<&str> = line.split('\0').collect();
                if cols.len() >= 4 {
                    let is_head = cols[0].trim() == "*";
                    let name = cols[1].to_string();
                    let upstream = if cols[2].is_empty() {
                        None
                    } else {
                        Some(cols[2].to_string())
                    };
                    let (ahead, behind) = parse_track_counts(cols[3]);
                    local_branches.push(BranchInfo {
                        name,
                        is_head,
                        upstream,
                        ahead,
                        behind,
                    });
                }
            }
        }

        let rem_br_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["for-each-ref", "--format=%(refname:short)", "refs/remotes"])
            .output()
            .map_err(|e| e.to_string())?;
        let remote_branches = String::from_utf8_lossy(&rem_br_out.stdout)
            .lines()
            .filter(|l| !l.ends_with("/HEAD") && !l.is_empty())
            .map(|s| s.to_string())
            .collect();

        let tag_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["tag", "--list"])
            .output()
            .map_err(|e| e.to_string())?;
        let tags = String::from_utf8_lossy(&tag_out.stdout)
            .lines()
            .filter(|l| !l.is_empty())
            .map(|s| s.to_string())
            .collect();

        let rem_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["remote", "-v"])
            .output()
            .map_err(|e| e.to_string())?;
        let mut remotes = Vec::new();
        let mut remote_urls = BTreeMap::new();
        for line in String::from_utf8_lossy(&rem_out.stdout).lines() {
            let mut parts = line.split_whitespace();
            if let (Some(name), Some(url)) = (parts.next(), parts.next()) {
                if !remotes.iter().any(|r| r == name) {
                    remotes.push(name.to_string());
                }
                remote_urls
                    .entry(name.to_string())
                    .or_insert_with(|| url.to_string());
            }
        }

        let other_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["for-each-ref", "--format=%(refname)"])
            .output()
            .map_err(|e| e.to_string())?;
        let other_refs = String::from_utf8_lossy(&other_out.stdout)
            .lines()
            .filter(|l| {
                !l.is_empty()
                    && !l.starts_with("refs/heads/")
                    && !l.starts_with("refs/remotes/")
                    && !l.starts_with("refs/tags/")
                    && *l != "refs/stash"
            })
            .map(|l| l.strip_prefix("refs/").unwrap_or(l).to_string())
            .collect();

        Ok(RefsSummary {
            local_branches,
            remote_branches,
            tags,
            other_refs,
            remotes,
            remote_urls,
            merge_state: detect_merge_state(&root),
            bisect_active: root.join(".git").join("BISECT_LOG").exists(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn parse_track_counts(track: &str) -> (i64, i64) {
    let mut ahead = 0;
    let mut behind = 0;
    let inner = track.trim_matches(|c| c == '[' || c == ']');
    for part in inner.split(',') {
        let p = part.trim();
        if let Some(a) = p.strip_prefix("ahead ") {
            ahead = a.parse().unwrap_or(0);
        } else if let Some(b) = p.strip_prefix("behind ") {
            behind = b.parse().unwrap_or(0);
        }
    }
    (ahead, behind)
}

pub async fn branch_op(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    action: &str,
    name: &str,
    new_name: Option<&str>,
    start_point: Option<&str>,
    force: bool,
) -> Result<String, String> {
    let target_name = name.trim();
    let needs_name = !matches!(
        action,
        "undo_last_commit" | "split_head" | "bisect_start" | "bisect_good" | "bisect_bad"
            | "bisect_reset" | "prune_worktrees" | "gc" | "clean_wt"
    );
    if needs_name && target_name.is_empty() {
        return Err("Branch or tag name cannot be empty".to_string());
    }
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let mut cmd = git_cmd();
    cmd.arg("-C").arg(repo_root);
    match action {
        "create" => {
            cmd.args(["checkout", "-b", target_name]);
            if let Some(sp) = start_point.map(str::trim).filter(|s| !s.is_empty()) {
                cmd.arg(sp);
            }
        }
        "checkout" => {
            cmd.args(["checkout", target_name]);
        }
        "rename" => {
            let next = new_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("New branch name required")?;
            cmd.args(["branch", "-m", target_name, next]);
        }
        "delete" => {
            cmd.args(["branch", if force { "-D" } else { "-d" }, target_name]);
        }
        "merge" => {
            cmd.args(["merge", target_name]);
        }
        "fast_forward" => {
            cmd.args(["merge", "--ff-only", target_name]);
        }
        "cherry_pick" => {
            cmd.args(["cherry-pick", target_name]);
        }
        "revert" => {
            cmd.args(["revert", "--no-edit", target_name]);
        }
        "rebase" => {
            cmd.args(["rebase", target_name]);
        }
        "reset" => {
            let mode = match start_point.map(str::trim).unwrap_or("mixed") {
                "soft" => "--soft",
                "hard" => "--hard",
                _ => "--mixed",
            };
            cmd.args(["reset", mode, target_name]);
        }
        "undo_last_commit" => {
            cmd.args(["reset", "--soft", "HEAD~1"]);
        }
        "edit_message" => {
            let msg = new_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("Commit message required")?;
            cmd.args(["commit", "--amend", "-m", msg]);
        }
        "split_head" => {
            cmd.args(["reset", "--mixed", "HEAD~1"]);
        }
        "set_upstream" => {
            let up = new_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("Upstream branch required")?;
            cmd.args(["branch", "--set-upstream-to", up, target_name]);
        }
        "unset_upstream" => {
            cmd.args(["branch", "--unset-upstream", target_name]);
        }
        "rename_remote" => {
            let next = new_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("New remote name required")?;
            cmd.args(["remote", "rename", target_name, next]);
        }
        "remove_remote" => {
            cmd.args(["remote", "remove", target_name]);
        }
        "bisect_start" => {
            cmd.args(["bisect", "start"]);
        }
        "bisect_good" => {
            cmd.args(["bisect", "good"]);
            if !target_name.is_empty() && target_name != "HEAD" {
                cmd.arg(target_name);
            }
        }
        "bisect_bad" => {
            cmd.args(["bisect", "bad"]);
            if !target_name.is_empty() && target_name != "HEAD" {
                cmd.arg(target_name);
            }
        }
        "bisect_reset" => {
            cmd.args(["bisect", "reset"]);
        }
        "flow_feature_start" => {
            let clean = target_name.strip_prefix("feature/").unwrap_or(target_name);
            cmd.args(["checkout", "-b", &format!("feature/{clean}")]);
        }
        "flow_feature_finish" => {
            let clean = target_name.strip_prefix("feature/").unwrap_or(target_name);
            let branch_full = format!("feature/{clean}");
            cmd.args(["merge", "--no-ff", &branch_full]);
        }
        "flow_release_start" => {
            let clean = target_name.strip_prefix("release/").unwrap_or(target_name);
            cmd.args(["checkout", "-b", &format!("release/{clean}")]);
        }
        "flow_hotfix_start" => {
            let clean = target_name.strip_prefix("hotfix/").unwrap_or(target_name);
            cmd.args(["checkout", "-b", &format!("hotfix/{clean}")]);
        }
        "prune_worktrees" => {
            cmd.args(["worktree", "prune"]);
        }
        "gc" => {
            cmd.args(["gc", "--auto"]);
        }
        "clean_wt" => {
            cmd.args(["clean", "-fd"]);
        }
        "create_tag" => {
            cmd.args(["tag", target_name]);
            if let Some(sp) = start_point.map(str::trim).filter(|s| !s.is_empty()) {
                cmd.arg(sp);
            }
        }
        "delete_tag" => {
            cmd.args(["tag", "-d", target_name]);
        }
        _ => return Err("Unsupported branch/tag action".to_string()),
    }

    let out = cmd.output().map_err(|e| e.to_string())?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();

    if !out.status.success() {
        if (action == "merge" || action == "cherry_pick" || action == "rebase" || action == "revert")
            && combined.contains("CONFLICT")
        {
            return Ok(combined);
        }
        return Err(combined);
    }
    Ok(combined)
}

/// Remote and remote branch name that a local branch tracks.
fn tracked_remote_branch(repo_root: &Path, branch: &str) -> Option<(String, String)> {
    let remote = read_cfg_val(repo_root, &format!("branch.{branch}.remote"));
    let merge = read_cfg_val(repo_root, &format!("branch.{branch}.merge"));
    let name = merge.strip_prefix("refs/heads/")?;
    // "." means the branch tracks another local branch, so there is no remote side.
    (!remote.is_empty() && remote != ".").then(|| (remote, name.to_string()))
}

/// `remote/branch` a push would update when that name differs from the local branch.
pub fn different_push_upstream(repo_root: &Path, remote: &str, branch: Option<&str>) -> Option<String> {
    let local = match branch.map(str::trim).filter(|s| !s.is_empty()) {
        Some(b) => b.to_string(),
        None => run_git_simple(repo_root, &["symbolic-ref", "--short", "HEAD"]).ok()?,
    };
    let (rem, name) = tracked_remote_branch(repo_root, &local)?;
    let same_remote = remote.trim().is_empty() || remote.trim() == rem;
    (same_remote && name != local).then(|| format!("{rem}/{name}"))
}

pub async fn sync_repo(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    op: &str,
    remote: &str,
    branch: Option<&str>,
    rebase_pull: bool,
    force_with_lease: bool,
) -> Result<String, String> {
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let current = run_git_simple(repo_root, &["symbolic-ref", "--short", "HEAD"]).ok();
    let requested = branch.map(str::trim).filter(|s| !s.is_empty());
    let local = requested.or(current.as_deref());
    let tracked = local.and_then(|b| tracked_remote_branch(repo_root, b));
    let rem = match (remote.trim(), &tracked) {
        ("", Some((r, _))) => r.as_str(),
        ("", None) => "origin",
        (r, _) => r,
    };
    // The remote branch can have a different name than the local one.
    let tracked_name = tracked
        .as_ref()
        .filter(|(r, _)| r.as_str() == rem)
        .map(|(_, b)| b.as_str());

    let mut cmd = git_cmd();
    cmd.arg("-C").arg(repo_root);
    match op {
        "fetch" => {
            cmd.args(["fetch", "--prune", rem]);
        }
        "pull" => {
            cmd.arg("pull");
            if rebase_pull {
                cmd.arg("--rebase");
            }
            cmd.arg(rem);
            // Without a branch, git merges the one the current branch tracks.
            if let Some(b) = requested {
                if tracked_name.is_none() || requested != current.as_deref() {
                    cmd.arg(b);
                }
            }
        }
        "push" => {
            cmd.arg("push");
            if force_with_lease {
                cmd.arg("--force-with-lease");
            }
            cmd.args(["-u", rem]);
            match (local, tracked_name) {
                (Some(l), Some(t)) if l != t => cmd.arg(format!("{l}:refs/heads/{t}")),
                _ => cmd.arg(requested.unwrap_or("HEAD")),
            };
        }
        _ => return Err("Unsupported sync operation".to_string()),
    }

    let out = cmd.output().map_err(|e| e.to_string())?;
    let summary = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();

    if !out.status.success() {
        if op == "pull" && summary.contains("CONFLICT") {
            return Ok(summary);
        }
        return Err(summary);
    }
    Ok(if summary.is_empty() {
        format!("{op} completed")
    } else {
        summary
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictChunk {
    pub index: usize,
    pub start_line: usize,
    pub end_line: usize,
    pub ours_text: String,
    pub base_text: Option<String>,
    pub theirs_text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFileResponse {
    pub path: String,
    pub stub_reason: Option<String>,
    pub base: String,
    pub ours: String,
    pub theirs: String,
    pub working: String,
    pub chunks: Vec<ConflictChunk>,
}

pub async fn load_conflict(repo_root: &Path, rel_path: &str) -> Result<ConflictFileResponse, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    retry_on_index_lock(move || load_conflict_sync(&root, &rel)).await
}

fn load_conflict_sync(repo_root: &Path, rel_path: &str) -> Result<ConflictFileResponse, String> {
    let target = resolve_repo_subpath(repo_root, rel_path)?;
    let wt_bytes = if target.is_file() {
        let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
        if meta.len() as usize > MAX_DIFF_BYTES {
            return Ok(ConflictFileResponse {
                path: rel_path.to_string(),
                stub_reason: Some("size_limit_2mb".to_string()),
                base: String::new(),
                ours: String::new(),
                theirs: String::new(),
                working: String::new(),
                chunks: vec![],
            });
        }
        std::fs::read(&target).map_err(|e| e.to_string())?
    } else {
        Vec::new()
    };

    if let Some(reason) = check_blob_guard(&wt_bytes) {
        return Ok(ConflictFileResponse {
            path: rel_path.to_string(),
            stub_reason: Some(reason.to_string()),
            base: String::new(),
            ours: String::new(),
            theirs: String::new(),
            working: String::new(),
            chunks: vec![],
        });
    }

    let base_b = read_git_object_bytes(repo_root, &format!(":1:{rel_path}")).unwrap_or(None).unwrap_or_default();
    let ours_b = read_git_object_bytes(repo_root, &format!(":2:{rel_path}")).unwrap_or(None).unwrap_or_default();
    let theirs_b = read_git_object_bytes(repo_root, &format!(":3:{rel_path}")).unwrap_or(None).unwrap_or_default();

    let working = String::from_utf8_lossy(&wt_bytes).to_string();
    let chunks = parse_conflict_markers(&working);

    Ok(ConflictFileResponse {
        path: rel_path.to_string(),
        stub_reason: None,
        base: String::from_utf8_lossy(&base_b).to_string(),
        ours: String::from_utf8_lossy(&ours_b).to_string(),
        theirs: String::from_utf8_lossy(&theirs_b).to_string(),
        working,
        chunks,
    })
}

fn parse_conflict_markers(content: &str) -> Vec<ConflictChunk> {
    let lines: Vec<&str> = content.lines().collect();
    let mut chunks = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        if lines[i].starts_with("<<<<<<<") {
            let start = i;
            i += 1;
            let mut ours = Vec::new();
            let mut base = Vec::new();
            let mut theirs = Vec::new();
            let mut section = 0; // 0=ours, 1=base, 2=theirs
            let mut has_base = false;

            while i < lines.len() && !lines[i].starts_with(">>>>>>>") {
                if lines[i].starts_with("|||||||") {
                    section = 1;
                    has_base = true;
                } else if lines[i].starts_with("=======") {
                    section = 2;
                } else {
                    match section {
                        0 => ours.push(lines[i]),
                        1 => base.push(lines[i]),
                        _ => theirs.push(lines[i]),
                    }
                }
                i += 1;
            }
            let end = i.min(lines.len().saturating_sub(1));
            chunks.push(ConflictChunk {
                index: chunks.len(),
                start_line: start,
                end_line: end,
                ours_text: ours.join("\n"),
                base_text: if has_base { Some(base.join("\n")) } else { None },
                theirs_text: theirs.join("\n"),
            });
        }
        i += 1;
    }
    chunks
}

pub async fn resolve_conflict(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    rel_path: &str,
    content: &str,
    mark_resolved: bool,
) -> Result<(), String> {
    let target = resolve_repo_subpath(repo_root, rel_path)?;
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    std::fs::write(&target, content.as_bytes()).map_err(|e| e.to_string())?;
    if mark_resolved {
        let out = git_cmd()
            .arg("-C")
            .arg(repo_root)
            .args(["add", "--", rel_path])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }
    }
    Ok(())
}

pub async fn merge_state_op(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    action: &str,
) -> Result<String, String> {
    let state = detect_merge_state(repo_root);
    if state == "none" {
        return Err("No active merge, rebase, or cherry-pick in progress".to_string());
    }
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let args: Vec<&str> = match (state.as_str(), action) {
        ("merge", "continue") => vec!["merge", "--continue"],
        ("merge", "abort") => vec!["merge", "--abort"],
        ("rebase", "continue") => vec!["rebase", "--continue"],
        ("rebase", "skip") => vec!["rebase", "--skip"],
        ("rebase", "abort") => vec!["rebase", "--abort"],
        ("cherry-pick", "continue") => vec!["cherry-pick", "--continue"],
        ("cherry-pick", "abort") => vec!["cherry-pick", "--abort"],
        _ => return Err("Unsupported merge-state action".to_string()),
    };

    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .env("GIT_EDITOR", "true")
        .args(&args)
        .output()
        .map_err(|e| e.to_string())?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    Ok(format!("{state} {action} completed"))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub index: usize,
    pub reference: String,
    pub oid: String,
    pub message: String,
    pub created_at: i64,
}

pub async fn list_stashes(repo_root: &Path) -> Result<Vec<StashEntry>, String> {
    let root = repo_root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["stash", "list", "--format=%gd%x00%H%x00%gs%x00%ct"])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            if stderr.contains("bad revision 'refs/stash'") {
                return Ok(Vec::new());
            }
            return Err(stderr.to_string());
        }
        let entries = String::from_utf8_lossy(&out.stdout)
            .lines()
            .enumerate()
            .filter_map(|(idx, line)| {
                let cols: Vec<&str> = line.split('\0').collect();
                if cols.len() < 4 {
                    return None;
                }
                Some(StashEntry {
                    index: idx,
                    reference: cols[0].to_string(),
                    oid: cols[1].to_string(),
                    message: cols[2].to_string(),
                    created_at: cols[3].trim().parse().unwrap_or(0),
                })
            })
            .collect();
        Ok(entries)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn create_stash(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    message: Option<&str>,
    paths: Option<&[String]>,
    keep_index: bool,
    include_untracked: bool,
) -> Result<String, String> {
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let mut cmd = git_cmd();
    cmd.arg("-C").arg(repo_root).args(["stash", "push"]);
    if keep_index {
        cmd.arg("--keep-index");
    }
    if include_untracked {
        cmd.arg("--include-untracked");
    }
    if let Some(msg) = message.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["-m", msg]);
    }
    if let Some(ps) = paths {
        if !ps.is_empty() {
            for p in ps {
                let _ = resolve_repo_subpath(repo_root, p)?;
            }
            cmd.arg("--");
            cmd.args(ps);
        }
    }

    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

pub async fn get_stash_files(repo_root: &Path, index: usize) -> Result<Vec<CommitFileEntry>, String> {
    let root = repo_root.to_path_buf();
    let stash_ref = format!("stash@{{{index}}}");
    tokio::task::spawn_blocking(move || {
        let out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["stash", "show", "--name-status", "-u", &stash_ref])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let files = String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| {
                let mut parts = line.splitn(2, '\t');
                let status = parts.next()?.trim().to_string();
                let path = parts.next()?.trim().to_string();
                if path.is_empty() {
                    return None;
                }
                Some(CommitFileEntry {
                    status,
                    path,
                    additions: None,
                    deletions: None,
                })
            })
            .collect();
        Ok(files)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn compute_stash_file_diff(
    repo_root: &Path,
    index: usize,
    rel_path: &str,
    hunk_offset: usize,
    hunk_limit: usize,
) -> Result<DiffResponse, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    let stash_ref = format!("stash@{{{index}}}");
    resolve_repo_subpath(&root, &rel)?;
    tokio::task::spawn_blocking(move || {
        let old_res = read_git_object_bytes(&root, &format!("{stash_ref}^1:{rel}"));
        let mut new_res = read_git_object_bytes(&root, &format!("{stash_ref}:{rel}"));
        if matches!(new_res, Ok(None)) {
            if let Ok(Some(untracked)) = read_git_object_bytes(&root, &format!("{stash_ref}^3:{rel}")) {
                new_res = Ok(Some(untracked));
            }
        }
        Ok(diff_bytes_to_response(
            old_res,
            new_res,
            &rel,
            "stash",
            hunk_offset,
            hunk_limit,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn apply_stash(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    index: usize,
    action: &str,
    restore_index: bool,
) -> Result<String, String> {
    let sub = match action {
        "apply" => "apply",
        "pop" => "pop",
        "drop" => "drop",
        _ => return Err("Unsupported stash action".to_string()),
    };
    let stash_ref = format!("stash@{{{index}}}");
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let mut cmd = git_cmd();
    cmd.arg("-C").arg(repo_root).args(["stash", sub]);
    if restore_index && (action == "apply" || action == "pop") {
        cmd.arg("--index");
    }
    cmd.arg(&stash_ref);
    let out = cmd.output().map_err(|e| e.to_string())?;

    let msg = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();

    if !out.status.success() {
        if (action == "apply" || action == "pop") && msg.contains("CONFLICT") {
            return Ok(msg);
        }
        return Err(msg);
    }
    Ok(msg)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommitMeta {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub author_time: i64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub line_number: usize,
    pub sha: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameResponse {
    pub path: String,
    pub stub_reason: Option<String>,
    pub total_lines: usize,
    pub line_offset: usize,
    pub lines: Vec<BlameLine>,
    pub commits_by_sha: HashMap<String, BlameCommitMeta>,
}

pub async fn load_blame_slice(
    repo_root: &Path,
    rel_path: &str,
    sha: Option<&str>,
    line_offset: usize,
    line_limit: usize,
) -> Result<BlameResponse, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    let sha_opt = sha.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let limit = line_limit.clamp(1, 500);

    tokio::task::spawn_blocking(move || {
        let target = resolve_repo_subpath(&root, &rel)?;
        if sha_opt.is_none() && target.is_file() {
            let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
            if meta.len() as usize > MAX_DIFF_BYTES {
                return Ok(BlameResponse {
                    path: rel,
                    stub_reason: Some("size_limit_2mb".to_string()),
                    total_lines: 0,
                    line_offset: 0,
                    lines: vec![],
                    commits_by_sha: HashMap::new(),
                });
            }
            let probe = std::fs::read(&target).map_err(|e| e.to_string())?;
            if let Some(reason) = check_blob_guard(&probe) {
                return Ok(BlameResponse {
                    path: rel,
                    stub_reason: Some(reason.to_string()),
                    total_lines: 0,
                    line_offset: 0,
                    lines: vec![],
                    commits_by_sha: HashMap::new(),
                });
            }
        }

        let mut cmd = git_cmd();
        cmd.arg("-C").arg(&root).args(["blame", "--porcelain"]);
        if let Some(ref s) = sha_opt {
            cmd.arg(s);
        }
        cmd.arg("--").arg(&rel);

        let out = cmd.output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }

        let text = String::from_utf8_lossy(&out.stdout);
        let mut all_lines = Vec::new();
        let mut commits: HashMap<String, BlameCommitMeta> = HashMap::new();
        let mut current_sha = String::new();
        let mut current_num = 0usize;

        for raw in text.lines() {
            if let Some(code_line) = raw.strip_prefix('\t') {
                all_lines.push(BlameLine {
                    line_number: current_num,
                    sha: current_sha.clone(),
                    text: code_line.to_string(),
                });
                continue;
            }
            let parts: Vec<&str> = raw.split_whitespace().collect();
            if parts.len() >= 3 && parts[0].len() == 40 && parts[0].chars().all(|c| c.is_ascii_hexdigit()) {
                current_sha = parts[0].to_string();
                current_num = parts[2].parse().unwrap_or(all_lines.len() + 1);
                commits.entry(current_sha.clone()).or_insert_with(|| BlameCommitMeta {
                    sha: current_sha.clone(),
                    short_sha: current_sha[..7].to_string(),
                    author: String::new(),
                    author_time: 0,
                    summary: String::new(),
                });
            } else if let Some(entry) = commits.get_mut(&current_sha) {
                if let Some(a) = raw.strip_prefix("author ") {
                    entry.author = a.to_string();
                } else if let Some(t) = raw.strip_prefix("author-time ") {
                    entry.author_time = t.trim().parse().unwrap_or(0);
                } else if let Some(s) = raw.strip_prefix("summary ") {
                    entry.summary = s.to_string();
                }
            }
        }

        let total_lines = all_lines.len();
        let end = (line_offset + limit).min(total_lines);
        let slice = if line_offset < total_lines {
            all_lines[line_offset..end].to_vec()
        } else {
            vec![]
        };

        let visible_shas: HashSet<&str> = slice.iter().map(|l| l.sha.as_str()).collect();
        let filtered_commits = commits
            .into_iter()
            .filter(|(k, _)| visible_shas.contains(k.as_str()))
            .collect();

        Ok(BlameResponse {
            path: rel,
            stub_reason: None,
            total_lines,
            line_offset,
            lines: slice,
            commits_by_sha: filtered_commits,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Marks deleted and added lines whose trimmed content matches across diff hunks
/// (at least 8 non-whitespace chars) as moved blocks.
fn annotate_moved_blocks(hunks: &mut [DiffHunk]) {
    let mut dels: HashMap<String, Vec<(usize, usize)>> = HashMap::new();
    let mut adds: HashMap<String, Vec<(usize, usize)>> = HashMap::new();

    for (hi, h) in hunks.iter().enumerate() {
        for (li, l) in h.lines.iter().enumerate() {
            let trimmed = l.text.trim();
            if trimmed.len() < 8 {
                continue;
            }
            if l.kind == "del" {
                dels.entry(trimmed.to_string()).or_default().push((hi, li));
            } else if l.kind == "add" {
                adds.entry(trimmed.to_string()).or_default().push((hi, li));
            }
        }
    }

    for (key, del_locs) in dels {
        if let Some(add_locs) = adds.get(&key) {
            for (hi, li) in del_locs {
                hunks[hi].lines[li].moved = true;
            }
            for &(hi, li) in add_locs {
                hunks[hi].lines[li].moved = true;
            }
        }
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseTodoItem {
    pub action: String, // pick | reword | squash | fixup | drop
    pub sha: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseResult {
    pub status: String, // done | conflict
    pub summary: String,
}

pub async fn interactive_rebase(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    onto_sha: &str,
    todo: &[RebaseTodoItem],
) -> Result<RebaseResult, String> {
    if todo.is_empty() {
        return Err("Rebase todo list cannot be empty".to_string());
    }
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let mut todo_buf = String::new();
    for item in todo {
        let act = match item.action.as_str() {
            "pick" | "squash" | "fixup" | "drop" => item.action.as_str(),
            _ => return Err(format!("Unsupported rebase action: {}", item.action)),
        };
        todo_buf.push_str(&format!("{act} {}\n", item.sha.trim()));
    }

    let tmp_dir = std::env::temp_dir().join(format!("sg-rebase-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    let todo_file = tmp_dir.join("todo.txt");
    std::fs::write(&todo_file, todo_buf.as_bytes()).map_err(|e| e.to_string())?;

    let editor_cmd = format!("cp '{}' ", todo_file.to_string_lossy().replace('\'', "'\\''"));
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .env("GIT_SEQUENCE_EDITOR", editor_cmd)
        .env("GIT_EDITOR", "true")
        .args(["rebase", "-i", onto_sha.trim()])
        .output()
        .map_err(|e| e.to_string());

    let _ = std::fs::remove_dir_all(&tmp_dir);
    let out = out?;
    let msg = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();

    if !out.status.success() {
        if msg.contains("CONFLICT") || detect_merge_state(repo_root) == "rebase" {
            return Ok(RebaseResult {
                status: "conflict".to_string(),
                summary: msg,
            });
        }
        return Err(msg);
    }

    Ok(RebaseResult {
        status: "done".to_string(),
        summary: if msg.is_empty() {
            "Interactive rebase completed".to_string()
        } else {
            msg
        },
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmoduleEntry {
    pub path: String,
    pub sha: String,
    pub status: String,
    pub branch: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingTreeFile {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingTreeResponse {
    pub files: Vec<WorkingTreeFile>,
    pub submodules: Vec<SubmoduleEntry>,
}

pub async fn list_working_tree(repo_root: &Path) -> Result<WorkingTreeResponse, String> {
    let root = repo_root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let status = read_status_sync(&root)?;
        let status_map: HashMap<String, (String, bool)> = status
            .files
            .into_iter()
            .map(|f| {
                let st = if f.conflicted {
                    "!".to_string()
                } else {
                    let ix = f.index_status.trim();
                    if !ix.is_empty() {
                        ix.to_string()
                    } else {
                        f.worktree_status
                    }
                };
                (f.path, (st, f.staged))
            })
            .collect();

        let ls_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["ls-files", "-z"])
            .output()
            .map_err(|e| e.to_string())?;

        let mut files = Vec::new();
        let mut seen = HashSet::new();
        for rec in ls_out.stdout.split(|&b| b == 0) {
            if rec.is_empty() {
                continue;
            }
            let p = String::from_utf8_lossy(rec).to_string();
            seen.insert(p.clone());
            let (st, staged) = status_map
                .get(&p)
                .cloned()
                .unwrap_or_else(|| ("clean".to_string(), false));
            files.push(WorkingTreeFile {
                path: p,
                status: st,
                staged,
            });
        }
        for (p, (st, staged)) in status_map {
            if seen.insert(p.clone()) {
                files.push(WorkingTreeFile {
                    path: p,
                    status: st,
                    staged,
                });
            }
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));

        // `git submodule` is a shell script and takes about a second on Windows, so run it only when needed.
        if !root.join(".gitmodules").is_file() {
            return Ok(WorkingTreeResponse { files, submodules: Vec::new() });
        }
        let sub_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["submodule", "status", "--recursive"])
            .output()
            .map_err(|e| e.to_string())?;
        let submodules = String::from_utf8_lossy(&sub_out.stdout)
            .lines()
            .filter_map(|line| {
                if line.len() < 2 {
                    return None;
                }
                let flag = &line[0..1];
                let rest = line[1..].trim();
                let mut cols = rest.split_whitespace();
                let sha = cols.next()?.to_string();
                let path = cols.next()?.to_string();
                let branch = cols
                    .next()
                    .unwrap_or("")
                    .trim_matches(|c| c == '(' || c == ')')
                    .to_string();
                let status = match flag {
                    "-" => "uninitialized",
                    "+" => "modified",
                    "U" => "conflict",
                    _ => "clean",
                }
                .to_string();
                Some(SubmoduleEntry {
                    path,
                    sha,
                    status,
                    branch,
                })
            })
            .collect();

        Ok(WorkingTreeResponse { files, submodules })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn update_submodules(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
) -> Result<String, String> {
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["submodule", "update", "--init", "--recursive"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    Ok("Submodules updated".to_string())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeEntry {
    pub path: String,
    pub head_sha: String,
    pub branch: String,
    pub is_main: bool,
}

pub async fn list_worktrees(repo_root: &Path) -> Result<Vec<WorktreeEntry>, String> {
    let root = repo_root.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["worktree", "list", "--porcelain"])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }
        let mut entries = Vec::new();
        let mut cur_path = String::new();
        let mut cur_head = String::new();
        let mut cur_branch = "detached".to_string();

        for line in String::from_utf8_lossy(&out.stdout).lines() {
            if line.trim().is_empty() {
                if !cur_path.is_empty() {
                    entries.push(WorktreeEntry {
                        is_main: entries.is_empty(),
                        path: cur_path.clone(),
                        head_sha: cur_head.clone(),
                        branch: cur_branch.clone(),
                    });
                    cur_path.clear();
                    cur_head.clear();
                    cur_branch = "detached".to_string();
                }
            } else if let Some(p) = line.strip_prefix("worktree ") {
                cur_path = p.to_string();
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                cur_head = h.to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                cur_branch = b.strip_prefix("refs/heads/").unwrap_or(b).to_string();
            }
        }
        if !cur_path.is_empty() {
            entries.push(WorktreeEntry {
                is_main: entries.is_empty(),
                path: cur_path,
                head_sha: cur_head,
                branch: cur_branch,
            });
        }
        Ok(entries)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn add_worktree(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    dest_path: &Path,
    branch_name: &str,
) -> Result<Vec<WorktreeEntry>, String> {
    let br = branch_name.trim();
    if br.is_empty() {
        return Err("Branch name required for worktree".to_string());
    }
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .arg("worktree")
        .arg("add")
        .arg("-b")
        .arg(br)
        .arg(dest_path)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    drop(_guard);
    list_worktrees(repo_root).await
}

pub async fn remove_worktree(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    wt_path: &Path,
) -> Result<Vec<WorktreeEntry>, String> {
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .arg("worktree")
        .arg("remove")
        .arg("--force")
        .arg(wt_path)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    drop(_guard);
    list_worktrees(repo_root).await
}

pub async fn rename_stash(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    index: usize,
    new_message: &str,
) -> Result<String, String> {
    let msg = new_message.trim();
    if msg.is_empty() {
        return Err("Stash message cannot be empty".to_string());
    }
    let stash_ref = format!("stash@{{{index}}}");
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    let rev = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["rev-parse", "--verify", &stash_ref])
        .output()
        .map_err(|e| e.to_string())?;
    if !rev.status.success() {
        return Err(String::from_utf8_lossy(&rev.stderr).trim().to_string());
    }
    let oid = String::from_utf8_lossy(&rev.stdout).trim().to_string();

    let drop_out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["stash", "drop", &stash_ref])
        .output()
        .map_err(|e| e.to_string())?;
    if !drop_out.status.success() {
        return Err(String::from_utf8_lossy(&drop_out.stderr).trim().to_string());
    }

    let store_out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["stash", "store", "-m", msg, &oid])
        .output()
        .map_err(|e| e.to_string())?;
    if !store_out.status.success() {
        return Err(String::from_utf8_lossy(&store_out.stderr).trim().to_string());
    }
    Ok(format!("Renamed {stash_ref} to {msg}"))
}

pub async fn run_file_op(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    action: &str,
    rel_path: &str,
    target: Option<&str>,
    sha: Option<&str>,
) -> Result<String, String> {
    let rel = rel_path.trim();
    if rel.is_empty() {
        return Err("File path required".to_string());
    }
    let full = resolve_repo_subpath(repo_root, rel)?;
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;

    match action {
        "ignore" => {
            let pattern = target
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(rel);
            let gi_path = repo_root.join(".gitignore");
            let existing = std::fs::read_to_string(&gi_path).unwrap_or_default();
            if !existing.lines().any(|l| l.trim() == pattern) {
                let mut f = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&gi_path)
                    .map_err(|e| e.to_string())?;
                if !existing.is_empty() && !existing.ends_with('\n') {
                    let _ = writeln!(f);
                }
                writeln!(f, "{pattern}").map_err(|e| e.to_string())?;
            }
            Ok(format!("Added {pattern} to .gitignore"))
        }
        "assume_unchanged" => run_git_simple(repo_root, &["update-index", "--assume-unchanged", rel]),
        "no_assume_unchanged" => run_git_simple(repo_root, &["update-index", "--no-assume-unchanged", rel]),
        "skip_worktree" => run_git_simple(repo_root, &["update-index", "--skip-worktree", rel]),
        "no_skip_worktree" => run_git_simple(repo_root, &["update-index", "--no-skip-worktree", rel]),
        "fix_eol" => {
            let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
            if bytes.contains(&0) {
                return Err("Cannot normalize line endings on binary file".to_string());
            }
            let text = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
            std::fs::write(&full, text.as_bytes()).map_err(|e| e.to_string())?;
            Ok(format!("Normalized LF line endings in {rel}"))
        }
        "rename" => {
            let dest = target
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("Destination path required")?;
            let _ = resolve_repo_subpath(repo_root, dest)?;
            let mv = git_cmd()
                .arg("-C")
                .arg(repo_root)
                .args(["mv", rel, dest])
                .output()
                .map_err(|e| e.to_string())?;
            if !mv.status.success() {
                let dest_full = repo_root.join(dest);
                if let Some(p) = dest_full.parent() {
                    let _ = std::fs::create_dir_all(p);
                }
                std::fs::rename(&full, &dest_full).map_err(|e| e.to_string())?;
            }
            Ok(format!("Moved {rel} -> {dest}"))
        }
        "delete" => {
            if full.is_file() {
                std::fs::remove_file(&full).map_err(|e| e.to_string())?;
                Ok(format!("Deleted {rel}"))
            } else {
                Err("Target file does not exist".to_string())
            }
        }
        "rollback" => {
            let rev = sha
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("HEAD");
            run_git_simple(repo_root, &["checkout", rev, "--", rel])
        }
        _ => Err("Unsupported file operation".to_string()),
    }
}

fn run_git_simple(repo_root: &Path, args: &[&str]) -> Result<String, String> {
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let msg = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok(if msg.is_empty() {
        args.join(" ")
    } else {
        msg
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoGitConfig {
    pub user_name: String,
    pub user_email: String,
    pub remote_url: String,
    pub core_autocrlf: String,
    pub fetch_prune: bool,
}

fn read_cfg_val(repo_root: &Path, key: &str) -> String {
    git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["config", "--get", key])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

// One git call for all values: starting git is slow on Windows.
fn read_repo_git_config(repo_root: &Path) -> Result<RepoGitConfig, String> {
    let out = git_cmd()
        .arg("-C")
        .arg(repo_root)
        .args(["config", "--list", "-z"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    // The last entry wins, as in git itself.
    let get = |key: &str| {
        text.split('\0')
            .filter_map(|entry| entry.split_once('\n'))
            .filter(|(k, _)| *k == key)
            .last()
            .map(|(_, v)| v.trim().to_string())
            .unwrap_or_default()
    };
    Ok(RepoGitConfig {
        user_name: get("user.name"),
        user_email: get("user.email"),
        remote_url: get("remote.origin.url"),
        core_autocrlf: get("core.autocrlf"),
        fetch_prune: get("fetch.prune").eq_ignore_ascii_case("true"),
    })
}

pub async fn get_repo_git_config(repo_root: &Path) -> Result<RepoGitConfig, String> {
    let root = repo_root.to_path_buf();
    tokio::task::spawn_blocking(move || read_repo_git_config(&root))
        .await
        .map_err(|e| e.to_string())?
}

pub async fn update_repo_git_config(
    mutexes: &RepoMutexRegistry,
    repo_root: &Path,
    cfg: &RepoGitConfig,
) -> Result<RepoGitConfig, String> {
    let repo_lock = mutexes.lock_for(repo_root).await;
    let _guard = repo_lock.lock().await;
    let current = get_repo_git_config(repo_root).await?;
    // Unchanged values may come from the global config, so do not copy them into the repo.
    let set_or_unset = |k: &str, old: &str, v: &str| -> Result<(), String> {
        if old == v.trim() {
            return Ok(());
        }
        let mut cmd = git_cmd();
        cmd.arg("-C").arg(repo_root);
        if v.trim().is_empty() {
            cmd.args(["config", "--unset-all", k]);
            let _ = cmd.output();
            Ok(())
        } else {
            let out = cmd
                .args(["config", k, v.trim()])
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
            } else {
                Ok(())
            }
        }
    };
    set_or_unset("user.name", &current.user_name, &cfg.user_name)?;
    set_or_unset("user.email", &current.user_email, &cfg.user_email)?;
    if !cfg.remote_url.trim().is_empty() {
        set_or_unset("remote.origin.url", &current.remote_url, &cfg.remote_url)?;
    }
    set_or_unset("core.autocrlf", &current.core_autocrlf, &cfg.core_autocrlf)?;
    let flag = |on: bool| if on { "true" } else { "false" };
    set_or_unset("fetch.prune", flag(current.fetch_prune), flag(cfg.fetch_prune))?;
    drop(_guard);
    get_repo_git_config(repo_root).await
}

pub async fn read_raw_file(
    repo_root: &Path,
    rel_path: &str,
    sha: Option<&str>,
) -> Result<String, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    let rev = sha.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    resolve_repo_subpath(&root, &rel)?;
    tokio::task::spawn_blocking(move || {
        let bytes = if let Some(s) = rev {
            read_git_object_bytes(&root, &format!("{s}:{rel}"))?.unwrap_or_default()
        } else {
            let target = resolve_repo_subpath(&root, &rel)?;
            std::fs::read(&target).map_err(|e| e.to_string())?
        };
        Ok(String::from_utf8_lossy(&bytes).to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn normalize_separators_for_platform(raw: &str, windows_mode: bool) -> String {
    let trimmed = raw.trim();
    if !windows_mode {
        return trimmed.to_string();
    }
    let prefix = if trimmed.starts_with("\\\\") || trimmed.starts_with("//") {
        "\\\\"
    } else {
        ""
    };
    let rest = if !prefix.is_empty() {
        &trimmed[2..]
    } else {
        trimmed
    };
    let mut normalized = rest.replace('/', "\\");
    while normalized.contains("\\\\") {
        normalized = normalized.replace("\\\\", "\\");
    }
    format!("{prefix}{normalized}")
}

fn normalize_host_path(raw: &str) -> PathBuf {
    PathBuf::from(normalize_separators_for_platform(raw, cfg!(windows)))
}

fn format_host_path(p: &Path) -> String {
    normalize_separators_for_platform(&p.to_string_lossy(), cfg!(windows))
}

#[cfg(windows)]
fn resolve_git_bash_candidates(git_bin: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for anc in git_bin.ancestors().skip(1).take(4) {
        out.push(anc.join("git-bash.exe"));
        out.push(anc.join("usr").join("bin").join("bash.exe"));
        out.push(anc.join("bin").join("sh.exe"));
    }
    out
}

#[cfg(windows)]
fn resolve_windows_git_shell() -> Option<(PathBuf, bool)> {
    let mut candidates = Vec::new();
    let active = normalize_host_path(&active_git_binary());
    if active.is_file() {
        candidates.extend(resolve_git_bash_candidates(&active));
    }
    if let Some(in_path) = find_executable_in_path(&["git.exe", "git"], &[]) {
        candidates.extend(resolve_git_bash_candidates(&PathBuf::from(in_path)));
    }
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local_app_data).join("Programs").join("Git").join("git-bash.exe"));
    }
    if let Some(home) = dirs::home_dir() {
        candidates.push(
            home.join("scoop")
                .join("apps")
                .join("git")
                .join("current")
                .join("git-bash.exe"),
        );
    }
    candidates.push(PathBuf::from(r"C:\Program Files\Git\git-bash.exe"));
    candidates.push(PathBuf::from(r"C:\Program Files (x86)\Git\git-bash.exe"));

    for c in candidates {
        if c.is_file() {
            let is_git_bash = c
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case("git-bash.exe"))
                .unwrap_or(false);
            return Some((c, is_git_bash));
        }
    }
    None
}

pub fn open_external_tool(target_path: &str, tool: &str) -> Result<String, String> {
    let target = normalize_host_path(target_path);
    let effective = if target.exists() {
        target.clone()
    } else if tool == "explorer" {
        target
            .parent()
            .filter(|p| p.exists())
            .map(Path::to_path_buf)
            .ok_or_else(|| "Target path does not exist".to_string())?
    } else {
        return Err("Target path does not exist".to_string());
    };
    let dir = if effective.is_file() {
        effective.parent().unwrap_or(&effective).to_path_buf()
    } else {
        effective.clone()
    };

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let spawn_result = match tool {
            "explorer" | "reveal_explorer" => {
                let mut c = Command::new("explorer.exe");
                if effective.is_file() {
                    let escaped = format_host_path(&effective).replace('"', "");
                    c.raw_arg(format!("/select,\"{escaped}\""));
                } else {
                    c.arg(&effective);
                }
                c.spawn()
            }
            "terminal" => Command::new("cmd.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["/C", "start", "RSGit Terminal", "/D"])
                .arg(&dir)
                .args(["cmd.exe", "/K"])
                .spawn(),
            "powershell" => Command::new("cmd.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["/C", "start", "RSGit PowerShell", "/D"])
                .arg(&dir)
                .args(["powershell.exe", "-NoExit"])
                .spawn(),
            "git_shell" => {
                if let Some((shell_bin, is_git_bash)) = resolve_windows_git_shell() {
                    if is_git_bash {
                        Command::new(&shell_bin)
                            .arg(format!("--cd={}", dir.display()))
                            .spawn()
                    } else {
                        Command::new("cmd.exe")
                            .creation_flags(CREATE_NO_WINDOW)
                            .args(["/C", "start", "RSGit Git-Shell", "/D"])
                            .arg(&dir)
                            .arg(&shell_bin)
                            .args(["--login", "-i"])
                            .spawn()
                    }
                } else {
                    Command::new("git-bash.exe")
                        .arg(format!("--cd={}", dir.display()))
                        .spawn()
                }
            }
            "vscode" => {
                let mut extra = vec![PathBuf::from(r"C:\Program Files\Microsoft VS Code\bin\code.cmd")];
                if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
                    extra.insert(
                        0,
                        PathBuf::from(local_app_data)
                            .join("Programs")
                            .join("Microsoft VS Code")
                            .join("bin")
                            .join("code.cmd"),
                    );
                }
                if let Some(code_bin) = find_executable_in_path(&["code.cmd", "code.exe", "code"], &extra) {
                    Command::new("cmd.exe")
                        .creation_flags(CREATE_NO_WINDOW)
                        .args(["/C", &code_bin])
                        .arg(&effective)
                        .spawn()
                } else {
                    Command::new("cmd.exe")
                        .creation_flags(CREATE_NO_WINDOW)
                        .args(["/C", "code"])
                        .arg(&effective)
                        .spawn()
                }
            }
            "editor" => Command::new("cmd.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["/C", "start", ""])
                .arg(&effective)
                .spawn(),
            _ => Command::new("cmd.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["/C", "start", "RSGit Open"])
                .arg(&effective)
                .spawn(),
        };
        spawn_result
            .map(|_| format!("Opened {} ({tool})", format_host_path(&effective)))
            .map_err(|e| format!("Failed to launch {tool}: {e}"))
    }

    #[cfg(not(windows))]
    {
        let spawn_result = match tool {
            "explorer" | "editor" => Command::new("xdg-open").arg(&effective).spawn(),
            "vscode" => Command::new("code").arg(&effective).spawn(),
            _ => Command::new("x-terminal-emulator")
                .current_dir(&dir)
                .spawn()
                .or_else(|_| Command::new("xdg-open").arg(&dir).spawn()),
        };
        spawn_result
            .map(|_| format!("Opened {} ({tool})", effective.display()))
            .map_err(|e| format!("Failed to launch {tool}: {e}"))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitProbeResult {
    pub git_path: String,
    pub git_version: Option<String>,
    pub lfs_version: Option<String>,
    pub bundled_available: bool,
    pub user_config_file: String,
    pub system_config_file: String,
    pub super_config_file: String,
}

fn build_cmd_for_bin(bin: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub async fn probe_git_environment(custom_path: Option<&str>) -> GitProbeResult {
    let custom = custom_path.map(|s| s.trim().to_string()).unwrap_or_default();
    tokio::task::spawn_blocking(move || {
        let bundled = detect_bundled_git();
        let bin = if custom.is_empty() || custom.eq_ignore_ascii_case("git") {
            "git".to_string()
        } else if custom.eq_ignore_ascii_case("bundled") {
            bundled.clone().unwrap_or_else(|| "git".to_string())
        } else {
            custom
        };

        let git_version = build_cmd_for_bin(&bin)
            .arg("--version")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .trim()
                    .trim_start_matches("git version ")
                    .to_string()
            });

        let lfs_version = build_cmd_for_bin(&bin)
            .args(["lfs", "version"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                let raw = String::from_utf8_lossy(&o.stdout);
                raw.split_whitespace()
                    .next()
                    .unwrap_or("")
                    .trim_start_matches("git-lfs/")
                    .to_string()
            });

        let user_cfg = dirs::home_dir()
            .map(|h| h.join(".gitconfig").to_string_lossy().to_string())
            .unwrap_or_else(|| "~/.gitconfig".to_string());
        let system_cfg = if cfg!(windows) {
            r"C:\Program Files\Git\etc\gitconfig".to_string()
        } else {
            "/etc/gitconfig".to_string()
        };
        let super_cfg = if cfg!(windows) {
            r"C:\ProgramData\Git\config".to_string()
        } else {
            "/etc/gitconfig".to_string()
        };

        GitProbeResult {
            git_path: bin,
            git_version,
            lfs_version,
            bundled_available: bundled.is_some(),
            user_config_file: user_cfg,
            system_config_file: system_cfg,
            super_config_file: super_cfg,
        }
    })
    .await
    .unwrap_or_else(|_| GitProbeResult {
        git_path: "git".to_string(),
        git_version: None,
        lfs_version: None,
        bundled_available: false,
        user_config_file: "~/.gitconfig".to_string(),
        system_config_file: "/etc/gitconfig".to_string(),
        super_config_file: "/etc/gitconfig".to_string(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalGitConfig {
    pub user_name: String,
    pub user_email: String,
    pub fetch_prune: bool,
    pub pull_rebase: String,
    pub pull_ff: String,
    pub push_default: String,
    pub push_auto_setup_remote: bool,
    pub push_follow_tags: bool,
    pub credential_helper: String,
    pub signing_key: String,
    pub commit_gpg_sign: bool,
    pub tag_gpg_sign: bool,
    pub gpg_format: String,
    pub core_quote_path: bool,
    pub i18n_commit_encoding: String,
    pub i18n_log_output_encoding: String,
    pub text_file_encoding: String,
    pub tag_grouping_enabled: bool,
    pub tag_grouping_separator: String,
    pub user_config_file: String,
    pub system_config_file: String,
    pub super_config_file: String,
}

fn read_global_cfg_val(key: &str) -> String {
    git_cmd()
        .args(["config", "--global", "--get", key])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

fn write_global_cfg_val(key: &str, val: &str) -> Result<(), String> {
    if val.trim().is_empty() {
        let _ = git_cmd().args(["config", "--global", "--unset-all", key]).output();
        Ok(())
    } else {
        let out = git_cmd()
            .args(["config", "--global", key, val.trim()])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        } else {
            Ok(())
        }
    }
}

pub async fn get_global_git_config() -> Result<GlobalGitConfig, String> {
    let probe = probe_git_environment(None).await;
    tokio::task::spawn_blocking(move || {
        let quote_raw = read_global_cfg_val("core.quotepath");
        let core_quote_path = if quote_raw.is_empty() {
            true
        } else {
            !quote_raw.eq_ignore_ascii_case("false")
        };
        Ok(GlobalGitConfig {
            user_name: read_global_cfg_val("user.name"),
            user_email: read_global_cfg_val("user.email"),
            fetch_prune: read_global_cfg_val("fetch.prune").eq_ignore_ascii_case("true"),
            pull_rebase: {
                let v = read_global_cfg_val("pull.rebase");
                if v.is_empty() { "false".to_string() } else { v }
            },
            pull_ff: read_global_cfg_val("pull.ff"),
            push_default: read_global_cfg_val("push.default"),
            push_auto_setup_remote: read_global_cfg_val("push.autoSetupRemote")
                .eq_ignore_ascii_case("true"),
            push_follow_tags: read_global_cfg_val("push.followTags").eq_ignore_ascii_case("true"),
            credential_helper: read_global_cfg_val("credential.helper"),
            signing_key: read_global_cfg_val("user.signingkey"),
            commit_gpg_sign: read_global_cfg_val("commit.gpgsign").eq_ignore_ascii_case("true"),
            tag_gpg_sign: read_global_cfg_val("tag.gpgsign").eq_ignore_ascii_case("true"),
            gpg_format: {
                let v = read_global_cfg_val("gpg.format");
                if v.is_empty() { "openpgp".to_string() } else { v }
            },
            core_quote_path,
            i18n_commit_encoding: read_global_cfg_val("i18n.commitencoding"),
            i18n_log_output_encoding: read_global_cfg_val("i18n.logoutputencoding"),
            text_file_encoding: {
                let v = read_global_cfg_val("gui.encoding");
                if v.is_empty() { "UTF-8".to_string() } else { v }
            },
            tag_grouping_enabled: read_global_cfg_val("rsgit.tagGrouping.enabled")
                .eq_ignore_ascii_case("true"),
            tag_grouping_separator: {
                let v = read_global_cfg_val("rsgit.tagGrouping.separator");
                if v.is_empty() { "/".to_string() } else { v }
            },
            user_config_file: probe.user_config_file,
            system_config_file: probe.system_config_file,
            super_config_file: probe.super_config_file,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn update_global_git_config(cfg: &GlobalGitConfig) -> Result<GlobalGitConfig, String> {
    let cloned = cfg.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        write_global_cfg_val("user.name", &cloned.user_name)?;
        write_global_cfg_val("user.email", &cloned.user_email)?;
        write_global_cfg_val("fetch.prune", if cloned.fetch_prune { "true" } else { "false" })?;
        write_global_cfg_val("pull.rebase", &cloned.pull_rebase)?;
        write_global_cfg_val("pull.ff", &cloned.pull_ff)?;
        write_global_cfg_val("push.default", &cloned.push_default)?;
        write_global_cfg_val(
            "push.autoSetupRemote",
            if cloned.push_auto_setup_remote { "true" } else { "false" },
        )?;
        write_global_cfg_val(
            "push.followTags",
            if cloned.push_follow_tags { "true" } else { "false" },
        )?;
        write_global_cfg_val("credential.helper", &cloned.credential_helper)?;
        write_global_cfg_val("user.signingkey", &cloned.signing_key)?;
        write_global_cfg_val(
            "commit.gpgsign",
            if cloned.commit_gpg_sign { "true" } else { "false" },
        )?;
        write_global_cfg_val(
            "tag.gpgsign",
            if cloned.tag_gpg_sign { "true" } else { "false" },
        )?;
        write_global_cfg_val("gpg.format", &cloned.gpg_format)?;
        write_global_cfg_val(
            "core.quotepath",
            if cloned.core_quote_path { "true" } else { "false" },
        )?;
        write_global_cfg_val("i18n.commitencoding", &cloned.i18n_commit_encoding)?;
        write_global_cfg_val("i18n.logoutputencoding", &cloned.i18n_log_output_encoding)?;
        write_global_cfg_val("gui.encoding", &cloned.text_file_encoding)?;
        write_global_cfg_val(
            "rsgit.tagGrouping.enabled",
            if cloned.tag_grouping_enabled { "true" } else { "false" },
        )?;
        write_global_cfg_val("rsgit.tagGrouping.separator", &cloned.tag_grouping_separator)?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    get_global_git_config().await
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProbeResult {
    pub codex_path: Option<String>,
    pub claude_path: Option<String>,
}

fn find_executable_in_path(names: &[&str], extra_paths: &[PathBuf]) -> Option<String> {
    for candidate in extra_paths {
        if candidate.is_file() {
            return Some(format_host_path(candidate));
        }
    }
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            for name in names {
                let p = dir.join(name);
                if p.is_file() {
                    return Some(format_host_path(&p));
                }
            }
        }
    }
    None
}

pub async fn probe_ai_clis() -> AiProbeResult {
    tokio::task::spawn_blocking(|| {
        let home = dirs::home_dir();
        let mut claude_extra = vec![
            PathBuf::from("/usr/local/bin/claude"),
            PathBuf::from("/usr/bin/claude"),
        ];
        let mut codex_extra = vec![
            PathBuf::from("/usr/local/bin/codex"),
            PathBuf::from("/usr/bin/codex"),
        ];
        if let Some(h) = &home {
            claude_extra.push(h.join(".local").join("bin").join("claude"));
            claude_extra.push(h.join(".npm-global").join("bin").join("claude"));
            codex_extra.push(h.join(".local").join("bin").join("codex"));
            codex_extra.push(h.join(".npm-global").join("bin").join("codex"));
            #[cfg(windows)]
            {
                claude_extra.push(h.join("AppData").join("Roaming").join("npm").join("claude.cmd"));
                claude_extra.push(
                    h.join("AppData")
                        .join("Roaming")
                        .join("npm")
                        .join("node_modules")
                        .join("@anthropic-ai")
                        .join("claude-code")
                        .join("bin")
                        .join("claude.exe"),
                );
                codex_extra.push(h.join("AppData").join("Roaming").join("npm").join("codex.cmd"));
            }
        }
        AiProbeResult {
            codex_path: find_executable_in_path(&["codex", "codex.exe", "codex.cmd"], &codex_extra),
            claude_path: find_executable_in_path(&["claude", "claude.exe", "claude.cmd"], &claude_extra),
        }
    })
    .await
    .unwrap_or(AiProbeResult {
        codex_path: None,
        claude_path: None,
    })
}

pub async fn generate_ai_commit_message(
    repo_root: &Path,
    provider: &str,
    cli_path: Option<&str>,
) -> Result<String, String> {
    let root = repo_root.to_path_buf();
    let prov = provider.trim().to_ascii_lowercase();
    let explicit = cli_path.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let probed = probe_ai_clis().await;
    let bin = explicit.or_else(|| match prov.as_str() {
        "claude" => probed.claude_path,
        "codex" => probed.codex_path,
        _ => probed.claude_path.or(probed.codex_path),
    });

    tokio::task::spawn_blocking(move || {
        let diff_out = git_cmd()
            .arg("-C")
            .arg(&root)
            .args(["diff", "--cached"])
            .output()
            .map_err(|e| e.to_string())?;
        let mut diff_text = String::from_utf8_lossy(&diff_out.stdout).to_string();
        if diff_text.trim().is_empty() {
            let wt_out = git_cmd()
                .arg("-C")
                .arg(&root)
                .args(["diff"])
                .output()
                .map_err(|e| e.to_string())?;
            diff_text = String::from_utf8_lossy(&wt_out.stdout).to_string();
        }
        if diff_text.trim().is_empty() {
            return Err("No staged or working-tree diff available for AI commit generation".to_string());
        }
        let truncated: String = diff_text.chars().take(12_000).collect();

        let Some(binary) = bin else {
            return Err("No Codex or Claude CLI configured. Open Preferences -> AI Integration -> Auto-Configure.".to_string());
        };

        let prompt = format!(
            "Write a concise conventional Git commit message (50-char subject, optional short body) for this diff. Return ONLY the commit message:\n\n{}",
            truncated
        );

        let mut cmd = build_cmd_for_bin(&binary);
        cmd.current_dir(&root);
        if prov == "codex" || binary.to_ascii_lowercase().contains("codex") {
            cmd.args(["exec", &prompt]);
        } else {
            cmd.args(["-p", &prompt]);
        }
        let out = cmd.output().map_err(|e| format!("Failed to invoke AI CLI ({binary}): {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "AI CLI failed to generate commit message".to_string()
            } else {
                err
            });
        }
        let msg = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if msg.is_empty() {
            return Err("AI CLI returned an empty commit message".to_string());
        }
        Ok(msg)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn split_cmd_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        match quote {
            Some(q) if ch == q => {
                quote = None;
            }
            Some(_) => cur.push(ch),
            None if ch == '"' || ch == '\'' => {
                quote = Some(ch);
            }
            None if ch.is_whitespace() => {
                if !cur.is_empty() {
                    args.push(std::mem::take(&mut cur));
                }
            }
            None => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        args.push(cur);
    }
    args
}

pub fn run_custom_external_tool(
    target_path: &str,
    repo_root: Option<&Path>,
    command: &str,
    arguments: &str,
) -> Result<String, String> {
    let cmd_raw = command.trim();
    if cmd_raw.is_empty() {
        return Err("External tool command cannot be empty".to_string());
    }
    if let Some(builtin) = cmd_raw.strip_prefix("builtin:") {
        return open_external_tool(target_path, builtin.trim());
    }
    let target = normalize_host_path(target_path);
    let target_str = format_host_path(&target);
    let file_name = target
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let repo_dir = repo_root
        .map(format_host_path)
        .unwrap_or_else(|| {
            target
                .parent()
                .map(format_host_path)
                .unwrap_or_default()
        });
    let git_dir = repo_root
        .map(|p| format_host_path(&p.join(".git")))
        .unwrap_or_default();
    let rsgit_dir = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(format_host_path))
        .unwrap_or_default();

    let subst = |s: &str| -> String {
        s.replace("${filePath}", &target_str)
            .replace("${fileName}", &file_name)
            .replace("${repoDir}", &repo_dir)
            .replace("${gitDir}", &git_dir)
            .replace("${rsgitDir}", &rsgit_dir)
    };

    let resolved_cmd = subst(cmd_raw);
    let resolved_args = split_cmd_args(&subst(arguments));
    let mut proc = build_cmd_for_bin(&resolved_cmd);
    if !repo_dir.is_empty() {
        let rd = Path::new(&repo_dir);
        if rd.is_dir() {
            proc.current_dir(rd);
        }
    }
    proc.args(&resolved_args);
    proc.spawn()
        .map(|_| format!("Launched {resolved_cmd}"))
        .map_err(|e| format!("Failed to launch {resolved_cmd}: {e}"))
}

fn parse_numstat_output(raw: &str) -> HashMap<String, (usize, usize)> {
    let mut map = HashMap::new();
    for line in raw.lines() {
        let cols: Vec<&str> = line.splitn(3, '\t').collect();
        if cols.len() != 3 {
            continue;
        }
        let Ok(adds) = cols[0].trim().parse::<usize>() else {
            continue;
        };
        let Ok(dels) = cols[1].trim().parse::<usize>() else {
            continue;
        };
        let path = cols[2].trim();
        if !path.is_empty() {
            map.insert(path.to_string(), (adds, dels));
        }
    }
    map
}

fn annotate_cross_file_moves(
    repo_root: &Path,
    sha: &str,
    current_rel: &str,
    hunks: &mut [DiffHunk],
) {
    let Ok(out) = git_cmd()
        .env("GIT_OPTIONAL_LOCKS", "0")
        .arg("-C")
        .arg(repo_root)
        .args(["show", "--unified=0", "--format=", sha])
        .output()
    else {
        return;
    };
    if !out.status.success() {
        return;
    }

    let mut del_sources: HashMap<String, String> = HashMap::new();
    let mut cur_file = String::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if let Some(rest) = line.strip_prefix("diff --git a/") {
            if let Some(b_idx) = rest.find(" b/") {
                cur_file = rest[b_idx + 3..].to_string();
            }
            continue;
        }
        if cur_file.is_empty() || cur_file == current_rel {
            continue;
        }
        if line.starts_with("---") || line.starts_with("+++") {
            continue;
        }
        if let Some(del_text) = line.strip_prefix('-') {
            let trimmed = del_text.trim();
            if trimmed.len() >= 8 {
                del_sources
                    .entry(trimmed.to_string())
                    .or_insert_with(|| cur_file.clone());
            }
        }
    }

    if del_sources.is_empty() {
        return;
    }

    for h in hunks.iter_mut() {
        for l in h.lines.iter_mut() {
            if l.kind == "add" {
                let trimmed = l.text.trim();
                if trimmed.len() >= 8 {
                    if let Some(src) = del_sources.get(trimmed) {
                        l.moved = true;
                        l.moved_from = Some(src.clone());
                    }
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    pub sha: String,
    pub short_sha: String,
    pub selector: String,
    pub action: String,
    pub authored_at: i64,
}

pub async fn get_reflog(repo_root: &Path, limit: usize) -> Result<Vec<ReflogEntry>, String> {
    let root = repo_root.to_path_buf();
    let max_entries = limit.clamp(1, 200);
    tokio::task::spawn_blocking(move || {
        let out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args([
                "reflog",
                "-n",
                &max_entries.to_string(),
                "--format=%H%x1f%h%x1f%gd%x1f%gs%x1f%ct",
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let entries = String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| {
                let cols: Vec<&str> = line.split('\x1f').collect();
                if cols.len() < 5 {
                    return None;
                }
                Some(ReflogEntry {
                    sha: cols[0].trim().to_string(),
                    short_sha: cols[1].trim().to_string(),
                    selector: cols[2].trim().to_string(),
                    action: cols[3].trim().to_string(),
                    authored_at: cols[4].trim().parse().unwrap_or(0),
                })
            })
            .collect();
        Ok(entries)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn image_mime_for_path(rel_path: &str) -> Option<&'static str> {
    let ext = Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        _ => None,
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageCompareResponse {
    pub path: String,
    pub is_image: bool,
    pub left_label: String,
    pub right_label: String,
    pub left_data_uri: Option<String>,
    pub right_data_uri: Option<String>,
}

pub async fn read_image_compare(
    repo_root: &Path,
    rel_path: &str,
    sha: Option<&str>,
    scope: &str,
) -> Result<ImageCompareResponse, String> {
    let root = repo_root.to_path_buf();
    let rel = rel_path.to_string();
    let sha_opt = sha.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let scope_s = scope.to_string();
    let abs = resolve_repo_subpath(&root, &rel)?;

    tokio::task::spawn_blocking(move || {
        let Some(mime) = image_mime_for_path(&rel) else {
            return Ok(ImageCompareResponse {
                path: rel,
                is_image: false,
                left_label: String::new(),
                right_label: String::new(),
                left_data_uri: None,
                right_data_uri: None,
            });
        };

        let to_uri = |bytes: Option<Vec<u8>>| -> Option<String> {
            bytes
                .filter(|b| !b.is_empty() && b.len() <= 4 * 1024 * 1024)
                .map(|b| format!("data:{mime};base64,{}", encode_base64(&b)))
        };

        let read_raw_git = |spec: &str| -> Option<Vec<u8>> {
            let out = git_cmd()
                .arg("-C")
                .arg(&root)
                .args(["cat-file", "-p", spec])
                .output()
                .ok()?;
            if out.status.success() {
                Some(out.stdout)
            } else {
                None
            }
        };

        let (left_label, right_label, left_bytes, right_bytes) = if let Some(s) = sha_opt {
            let parent = git_cmd()
                .arg("-C")
                .arg(&root)
                .args(["rev-parse", "--verify", &format!("{s}^")])
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
            let old_b = parent.and_then(|p| read_raw_git(&format!("{p}:{rel}")));
            let new_b = read_raw_git(&format!("{s}:{rel}"));
            let short = &s[..7.min(s.len())];
            (format!("{short}^"), short.to_string(), old_b, new_b)
        } else if scope_s == "index" {
            (
                "HEAD".to_string(),
                "Index (Staged)".to_string(),
                read_raw_git(&format!("HEAD:{rel}")),
                read_raw_git(&format!(":0:{rel}")),
            )
        } else {
            let idx_b = read_raw_git(&format!(":0:{rel}")).or_else(|| read_raw_git(&format!("HEAD:{rel}")));
            let wt_b = std::fs::read(&abs).ok();
            ("Index / HEAD".to_string(), "Working Tree".to_string(), idx_b, wt_b)
        };

        Ok(ImageCompareResponse {
            path: rel,
            is_image: true,
            left_label,
            right_label,
            left_data_uri: to_uri(left_bytes),
            right_data_uri: to_uri(right_bytes),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrVirtualDiffResponse {
    pub base_ref: String,
    pub head_ref: String,
    pub merge_base: String,
    pub files: Vec<CommitFileEntry>,
    pub selected_path: Option<String>,
    pub diff: Option<DiffResponse>,
    pub note: Option<String>,
}

fn resolve_git_ref_candidate(repo_root: &Path, name: &str) -> Option<String> {
    let clean = name.trim();
    if clean.is_empty() {
        return None;
    }
    for cand in [
        clean.to_string(),
        format!("origin/{clean}"),
        format!("refs/heads/{clean}"),
        format!("refs/remotes/origin/{clean}"),
    ] {
        let ok = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(repo_root)
            .args(["rev-parse", "--verify", &cand])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if ok {
            return Some(cand);
        }
    }
    None
}

pub async fn compute_pr_virtual_diff(
    repo_root: &Path,
    base_branch: &str,
    head_branch: &str,
    selected_path: Option<&str>,
) -> Result<PrVirtualDiffResponse, String> {
    let root = repo_root.to_path_buf();
    let base_s = base_branch.to_string();
    let head_s = head_branch.to_string();
    let sel_opt = selected_path.map(|s| s.to_string());

    tokio::task::spawn_blocking(move || {
        let Some(base_ref) = resolve_git_ref_candidate(&root, &base_s) else {
            return Ok(PrVirtualDiffResponse {
                base_ref: base_s,
                head_ref: head_s,
                merge_base: String::new(),
                files: Vec::new(),
                selected_path: None,
                diff: None,
                note: Some("Fetch remote refs to compute local Virtual Merge Commit diff.".to_string()),
            });
        };
        let Some(head_ref) = resolve_git_ref_candidate(&root, &head_s) else {
            return Ok(PrVirtualDiffResponse {
                base_ref,
                head_ref: head_s,
                merge_base: String::new(),
                files: Vec::new(),
                selected_path: None,
                diff: None,
                note: Some("Fetch PR source branch ref to preview Virtual Merge Commit diff locally.".to_string()),
            });
        };

        let mb_out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["merge-base", &base_ref, &head_ref])
            .output()
            .map_err(|e| e.to_string())?;
        let merge_base = if mb_out.status.success() {
            String::from_utf8_lossy(&mb_out.stdout).trim().to_string()
        } else {
            base_ref.clone()
        };

        let ns_out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["diff", "--name-status", &merge_base, &head_ref])
            .output()
            .map_err(|e| e.to_string())?;
        let num_out = git_cmd()
            .env("GIT_OPTIONAL_LOCKS", "0")
            .arg("-C")
            .arg(&root)
            .args(["diff", "--numstat", &merge_base, &head_ref])
            .output()
            .ok();
        let numstats = num_out
            .filter(|o| o.status.success())
            .map(|o| parse_numstat_output(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();

        let files: Vec<CommitFileEntry> = String::from_utf8_lossy(&ns_out.stdout)
            .lines()
            .filter_map(|line| {
                let mut cols = line.splitn(2, '\t');
                let status = cols.next()?.trim().to_string();
                let path = cols.next()?.trim().to_string();
                if path.is_empty() {
                    return None;
                }
                let st = numstats.get(&path).copied();
                Some(CommitFileEntry {
                    status,
                    path,
                    additions: st.map(|s| s.0),
                    deletions: st.map(|s| s.1),
                })
            })
            .collect();

        let target_file = sel_opt
            .filter(|p| files.iter().any(|f| f.path == *p))
            .or_else(|| files.first().map(|f| f.path.clone()));

        let diff_resp = if let Some(ref rel) = target_file {
            if resolve_repo_subpath(&root, rel).is_ok() {
                let old_res = read_git_object_bytes(&root, &format!("{merge_base}:{rel}"));
                let new_res = read_git_object_bytes(&root, &format!("{head_ref}:{rel}"));
                Some(diff_bytes_to_response(old_res, new_res, rel, "pr", 0, 100))
            } else {
                None
            }
        } else {
            None
        };

        Ok(PrVirtualDiffResponse {
            base_ref,
            head_ref,
            merge_base,
            files,
            selected_path: target_file,
            diff: diff_resp,
            note: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
