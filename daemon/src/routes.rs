use crate::git_engine;
use crate::hosting;
use crate::mutex::RepoMutexRegistry;
use crate::store::{Store, UserPreferences, DEFAULT_USER_ID};
use crate::vault::CredentialVault;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, Query, State,
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use notify::RecursiveMode;
use notify_debouncer_mini::new_debouncer;
use serde::Deserialize;
use serde_json::json;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

pub type FolderPickerFn = Arc<dyn Fn() -> Option<String> + Send + Sync>;

#[derive(Clone)]
pub struct AppState {
    pub store: Store,
    pub mutexes: RepoMutexRegistry,
    pub folder_picker: Option<FolderPickerFn>,
    pub vault: CredentialVault,
}

type ApiResult<T> = Result<Json<T>, (StatusCode, Json<serde_json::Value>)>;

fn err_resp(code: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<serde_json::Value>) {
    (code, Json(json!({ "error": msg.into() })))
}

pub fn api_router() -> Router<AppState> {
    Router::new()
        .route("/capabilities", get(get_capabilities))
        .route("/updates/check", get(check_updates))
        .route("/fs/pick-folder", post(pick_folder))
        .route("/fs/open-external", post(open_external))
        .route("/fs/run-tool", post(run_custom_tool))
        .route("/probe-git", post(probe_git))
        .route("/probe-ai", post(probe_ai))
        .route("/git-config/global", get(global_git_config).put(global_git_config_update))
        .route("/credentials", get(list_credentials).post(add_credential).delete(clear_credentials))
        .route("/credentials/unlock", post(unlock_credentials))
        .route("/credentials/master-password", post(configure_master_password))
        .route("/credentials/{credId}", delete(delete_credential))
        .route("/credentials/{credId}/reveal", post(reveal_credential))
        .route("/preferences", get(get_preferences).put(update_preferences))
        .route("/settings", get(get_settings).put(update_settings))
        .route("/repos/{id}/ai/commit-message", post(repo_ai_commit_message))
        .route("/groups", post(create_group))
        .route("/repos", get(list_repos).post(register_repo))
        .route("/repos/scan", post(scan_repos))
        .route("/repos/batch", post(batch_register_repos))
        .route("/repos/clone", post(clone_repo))
        .route("/repos/{id}", get(get_repo).patch(update_repo).delete(remove_repo))
        .route("/repos/{id}/status", get(repo_status))
        .route("/repos/{id}/diff", get(repo_diff))
        .route("/repos/{id}/compare", get(repo_file_compare))
        .route("/repos/{id}/image-compare", get(repo_image_compare))
        .route("/repos/{id}/file-op", post(repo_file_op))
        .route("/repos/{id}/raw-file", get(repo_raw_file))
        .route("/repos/{id}/git-config", get(repo_git_config).put(repo_git_config_update))
        .route("/repos/{id}/stage", post(repo_stage))
        .route("/repos/{id}/commit", post(repo_commit))
        .route("/repos/{id}/graph", get(repo_graph))
        .route("/repos/{id}/reflog", get(repo_reflog))
        .route("/repos/{id}/commits/{sha}", get(commit_details))
        .route("/repos/{id}/commits/{sha}/diff", get(commit_file_diff))
        .route("/repos/{id}/refs", get(repo_refs))
        .route("/repos/{id}/branches", post(repo_branch_op))
        .route("/repos/{id}/sync", post(repo_sync))
        .route("/repos/{id}/conflicts", get(repo_conflict_load))
        .route("/repos/{id}/conflicts/resolve", post(repo_conflict_resolve))
        .route("/repos/{id}/merge-state", post(repo_merge_state))
        .route("/repos/{id}/stashes", get(repo_stashes_list).post(repo_stash_create))
        .route("/repos/{id}/stashes/{index}", get(repo_stash_details).post(repo_stash_action))
        .route("/repos/{id}/stashes/{index}/diff", get(repo_stash_file_diff))
        .route("/repos/{id}/blame", get(repo_blame))
        .route("/repos/{id}/events", get(repo_events_ws))
        .route("/account", delete(delete_account))
        .route("/hosting", get(list_hosting).post(connect_hosting))
        .route("/hosting/oauth/url", post(build_oauth_url))
        .route("/hosting/{accountId}", delete(disconnect_hosting))
        .route("/hosting/{accountId}/repos", get(list_hosting_repos))
        .route("/repos/{id}/prs", get(list_or_sync_prs).post(create_pr))
        .route("/repos/{id}/prs/{prNumber}/diff", get(pr_virtual_diff))
        .route("/repos/{id}/prs/{prNumber}/review", post(review_pr))
        .route("/repos/{id}/rebase", post(repo_rebase))
        .route("/repos/{id}/tree", get(repo_tree))
        .route("/repos/{id}/submodules/update", post(repo_submodules_update))
        .route("/repos/{id}/worktrees", get(repo_worktrees_list).post(repo_worktrees_add).delete(repo_worktrees_remove))
}

async fn get_preferences(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let prefs = state
        .store
        .get_preferences(DEFAULT_USER_ID)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "preferences": prefs })))
}

async fn update_preferences(
    State(state): State<AppState>,
    Json(body): Json<UserPreferences>,
) -> ApiResult<serde_json::Value> {
    let prefs = state
        .store
        .update_preferences(DEFAULT_USER_ID, &body)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    git_engine::set_git_binary_override(&prefs.git_path);
    Ok(Json(json!({ "preferences": prefs })))
}

#[derive(Deserialize)]
struct UpdateSettingsBody {
    entries: std::collections::BTreeMap<String, serde_json::Value>,
}

async fn get_settings(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let settings = state
        .store
        .get_ui_settings(DEFAULT_USER_ID)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "settings": settings })))
}

async fn update_settings(
    State(state): State<AppState>,
    Json(body): Json<UpdateSettingsBody>,
) -> ApiResult<serde_json::Value> {
    let settings = state
        .store
        .update_ui_settings(DEFAULT_USER_ID, &body.entries)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "settings": settings })))
}

#[derive(Deserialize)]
struct CreateGroupBody {
    name: String,
}

async fn create_group(
    State(state): State<AppState>,
    Json(body): Json<CreateGroupBody>,
) -> ApiResult<serde_json::Value> {
    let group = state
        .store
        .create_group(DEFAULT_USER_ID, &body.name)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "group": group })))
}

#[derive(Deserialize)]
struct ListReposQuery {
    q: Option<String>,
}

async fn list_repos(
    State(state): State<AppState>,
    Query(query): Query<ListReposQuery>,
) -> ApiResult<serde_json::Value> {
    let (groups, mut repositories) = state
        .store
        .list_repos(DEFAULT_USER_ID, query.q.as_deref())
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    repositories = tokio::task::spawn_blocking(move || {
        for r in &mut repositories {
            if let Some(live) = git_engine::read_live_head_branch(PathBuf::from(&r.local_path).as_path()) {
                r.default_branch = live;
            }
        }
        repositories
    })
    .await
    .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "groups": groups, "repositories": repositories })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterRepoBody {
    local_path: String,
    name: Option<String>,
    group_id: Option<String>,
}

async fn register_repo(
    State(state): State<AppState>,
    Json(body): Json<RegisterRepoBody>,
) -> ApiResult<serde_json::Value> {
    let raw_path = PathBuf::from(body.local_path.trim());
    let (canon, detected_name, remote_url, default_branch) =
        git_engine::validate_repo_dir(&raw_path).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let final_name = body
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&detected_name);

    let repo = state
        .store
        .register_repo(
            DEFAULT_USER_ID,
            &canon.to_string_lossy(),
            final_name,
            remote_url.as_deref(),
            &default_branch,
            body.group_id.as_deref(),
        )
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(json!({ "repository": repo })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanReposBody {
    root_path: String,
    max_depth: Option<usize>,
}

async fn scan_repos(Json(body): Json<ScanReposBody>) -> ApiResult<serde_json::Value> {
    let root = PathBuf::from(body.root_path.trim());
    let max_depth = body.max_depth.unwrap_or(4);
    let repos = tokio::task::spawn_blocking(move || git_engine::scan_repos_in_dir(&root, max_depth))
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "repositories": repos })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchRegisterBody {
    paths: Vec<String>,
    group_id: Option<String>,
}

async fn batch_register_repos(
    State(state): State<AppState>,
    Json(body): Json<BatchRegisterBody>,
) -> ApiResult<serde_json::Value> {
    let mut added = Vec::new();
    let mut errors = Vec::new();
    for raw in body.paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let raw_path = PathBuf::from(trimmed);
        match git_engine::validate_repo_dir(&raw_path) {
            Ok((canon, detected_name, remote_url, default_branch)) => {
                match state.store.register_repo(
                    DEFAULT_USER_ID,
                    &canon.to_string_lossy(),
                    &detected_name,
                    remote_url.as_deref(),
                    &default_branch,
                    body.group_id.as_deref(),
                ) {
                    Ok(repo) => added.push(repo),
                    Err(e) => errors.push(format!("{trimmed}: {e}")),
                }
            }
            Err(e) => errors.push(format!("{trimmed}: {e}")),
        }
    }
    Ok(Json(json!({ "repositories": added, "errors": errors })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloneRepoBody {
    remote_url: String,
    dest_path: String,
    recursive: Option<bool>,
}

async fn clone_repo(
    State(state): State<AppState>,
    Json(body): Json<CloneRepoBody>,
) -> ApiResult<serde_json::Value> {
    let dest = PathBuf::from(body.dest_path.trim());
    let cloned_path = git_engine::clone_repo(
        &body.remote_url,
        &dest,
        body.recursive.unwrap_or(false),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let (canon, detected_name, remote_url, default_branch) =
        git_engine::validate_repo_dir(&cloned_path)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let repo = state
        .store
        .register_repo(
            DEFAULT_USER_ID,
            &canon.to_string_lossy(),
            &detected_name,
            remote_url.as_deref().or(Some(body.remote_url.trim())),
            &default_branch,
            None,
        )
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(json!({ "repository": repo })))
}

async fn get_repo(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    Ok(Json(json!({ "repository": repo })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateRepoBody {
    is_favorite: Option<bool>,
    group_id: Option<Option<String>>,
}

async fn update_repo(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<UpdateRepoBody>,
) -> ApiResult<serde_json::Value> {
    let gid_ref = body.group_id.as_ref().map(|opt| opt.as_deref());
    let repo = state
        .store
        .update_repo(DEFAULT_USER_ID, &id, body.is_favorite, gid_ref)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "repository": repo })))
}

async fn remove_repo(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    state
        .store
        .remove_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    Ok(Json(json!({ "ok": true })))
}

async fn repo_status(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<git_engine::RepoStatus> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let status = git_engine::get_status(PathBuf::from(&repo.local_path).as_path())
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(status))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiffQuery {
    path: String,
    scope: Option<String>,
    hunk_offset: Option<usize>,
    hunk_limit: Option<usize>,
}

async fn repo_diff(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<DiffQuery>,
) -> ApiResult<git_engine::DiffResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let scope = query.scope.as_deref().unwrap_or("wt");
    let diff = git_engine::compute_diff(
        PathBuf::from(&repo.local_path).as_path(),
        &query.path,
        scope,
        query.hunk_offset.unwrap_or(0),
        query.hunk_limit.unwrap_or(50),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(diff))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileCompareQuery {
    path: String,
    sha: Option<String>,
    scope: Option<String>,
}

async fn repo_file_compare(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<FileCompareQuery>,
) -> ApiResult<git_engine::FileCompareResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let res = git_engine::compute_file_compare(
        PathBuf::from(&repo.local_path).as_path(),
        &query.path,
        query.sha.as_deref(),
        query.scope.as_deref().unwrap_or("wt"),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(res))
}

#[derive(Deserialize)]
struct StageBody {
    path: Option<String>,
    action: String,
    patch: Option<String>,
}

async fn repo_stage(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<StageBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    git_engine::stage_action(
        &state.mutexes,
        &root,
        body.path.as_deref().unwrap_or(""),
        &body.action,
        body.patch.as_deref(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "status": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitBody {
    message: String,
    amend: Option<bool>,
    sign_off: Option<bool>,
    file_paths: Option<Vec<String>>,
}

async fn repo_commit(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<CommitBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let sha = git_engine::commit(
        &state.mutexes,
        &root,
        &body.message,
        body.amend.unwrap_or(false),
        body.sign_off.unwrap_or(false),
        body.file_paths.as_deref(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "commitSha": sha, "status": status })))
}

async fn repo_image_compare(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<FileCompareQuery>,
) -> ApiResult<git_engine::ImageCompareResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let resp = git_engine::read_image_compare(
        PathBuf::from(&repo.local_path).as_path(),
        &query.path,
        query.sha.as_deref(),
        query.scope.as_deref().unwrap_or("wt"),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(resp))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GraphQuery {
    offset: Option<usize>,
    limit: Option<usize>,
    query: Option<String>,
    branch: Option<String>,
    include_incoming: Option<bool>,
    compact: Option<bool>,
}

async fn repo_graph(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<GraphQuery>,
) -> ApiResult<git_engine::GraphSliceResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let slice = git_engine::load_graph_slice(
        PathBuf::from(&repo.local_path).as_path(),
        query.offset.unwrap_or(0),
        query.limit.unwrap_or(200),
        query.query,
        query.branch,
        query.include_incoming.unwrap_or(true),
        query.compact.unwrap_or(false),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(slice))
}

async fn repo_reflog(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let entries = git_engine::get_reflog(PathBuf::from(&repo.local_path).as_path(), 80)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "entries": entries })))
}

async fn commit_details(
    State(state): State<AppState>,
    AxumPath((id, sha)): AxumPath<(String, String)>,
) -> ApiResult<git_engine::CommitDetails> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let details = git_engine::get_commit_details(PathBuf::from(&repo.local_path).as_path(), &sha)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(details))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitDiffQuery {
    path: String,
    hunk_offset: Option<usize>,
    hunk_limit: Option<usize>,
}

async fn commit_file_diff(
    State(state): State<AppState>,
    AxumPath((id, sha)): AxumPath<(String, String)>,
    Query(query): Query<CommitDiffQuery>,
) -> ApiResult<git_engine::DiffResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let diff = git_engine::compute_commit_file_diff(
        PathBuf::from(&repo.local_path).as_path(),
        &sha,
        &query.path,
        query.hunk_offset.unwrap_or(0),
        query.hunk_limit.unwrap_or(50),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(diff))
}

async fn repo_refs(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<git_engine::RefsSummary> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let refs = git_engine::list_refs(PathBuf::from(&repo.local_path).as_path())
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(refs))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BranchOpBody {
    action: String,
    name: String,
    new_name: Option<String>,
    start_point: Option<String>,
    force: Option<bool>,
}

async fn repo_branch_op(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<BranchOpBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let summary = git_engine::branch_op(
        &state.mutexes,
        &root,
        &body.action,
        &body.name,
        body.new_name.as_deref(),
        body.start_point.as_deref(),
        body.force.unwrap_or(false),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let refs = git_engine::list_refs(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "refs": refs, "status": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncBody {
    op: String,
    remote: Option<String>,
    branch: Option<String>,
    rebase_pull: Option<bool>,
    force_with_lease: Option<bool>,
    target_confirmed: Option<bool>,
}

async fn repo_sync(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<SyncBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let remote = body.remote.as_deref().unwrap_or("");
    if body.op == "push" && !body.target_confirmed.unwrap_or(false) {
        if let Some(upstream) =
            git_engine::different_push_upstream(&root, remote, body.branch.as_deref())
        {
            return Ok(Json(json!({ "confirmUpstream": upstream })));
        }
    }
    let summary = git_engine::sync_repo(
        &state.mutexes,
        &root,
        &body.op,
        remote,
        body.branch.as_deref(),
        body.rebase_pull.unwrap_or(false),
        body.force_with_lease.unwrap_or(false),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let refs = git_engine::list_refs(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "refs": refs, "status": status })))
}

#[derive(Deserialize)]
struct PathQuery {
    path: String,
}

async fn repo_conflict_load(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<PathQuery>,
) -> ApiResult<git_engine::ConflictFileResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let conflict = git_engine::load_conflict(PathBuf::from(&repo.local_path).as_path(), &query.path)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(conflict))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConflictResolveBody {
    path: String,
    content: String,
    mark_resolved: Option<bool>,
}

async fn repo_conflict_resolve(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<ConflictResolveBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    git_engine::resolve_conflict(
        &state.mutexes,
        &root,
        &body.path,
        &body.content,
        body.mark_resolved.unwrap_or(true),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "ok": true, "status": status })))
}

#[derive(Deserialize)]
struct MergeStateBody {
    action: String,
}

async fn repo_merge_state(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<MergeStateBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let summary = git_engine::merge_state_op(&state.mutexes, &root, &body.action)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    let refs = git_engine::list_refs(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "refs": refs, "status": status })))
}

async fn repo_stashes_list(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let repo_lock = state.mutexes.lock_for(&root).await;
    let _guard = repo_lock.lock().await;
    let stashes = git_engine::list_stashes(&root)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "stashes": stashes })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StashCreateBody {
    message: Option<String>,
    paths: Option<Vec<String>>,
    keep_index: Option<bool>,
    include_untracked: Option<bool>,
}

async fn repo_stash_create(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<StashCreateBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let summary = git_engine::create_stash(
        &state.mutexes,
        &root,
        body.message.as_deref(),
        body.paths.as_deref(),
        body.keep_index.unwrap_or(false),
        body.include_untracked.unwrap_or(false),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    let stashes = git_engine::list_stashes(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "stashes": stashes, "status": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StashActionBody {
    action: String,
    restore_index: Option<bool>,
    message: Option<String>,
}

async fn repo_stash_details(
    State(state): State<AppState>,
    AxumPath((id, index)): AxumPath<(String, usize)>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let repo_lock = state.mutexes.lock_for(&root).await;
    let _guard = repo_lock.lock().await;
    let files = git_engine::get_stash_files(&root, index)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "files": files })))
}

async fn repo_stash_file_diff(
    State(state): State<AppState>,
    AxumPath((id, index)): AxumPath<(String, usize)>,
    Query(query): Query<CommitDiffQuery>,
) -> ApiResult<git_engine::DiffResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let diff = git_engine::compute_stash_file_diff(
        PathBuf::from(&repo.local_path).as_path(),
        index,
        &query.path,
        query.hunk_offset.unwrap_or(0),
        query.hunk_limit.unwrap_or(50),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(diff))
}

async fn repo_stash_action(
    State(state): State<AppState>,
    AxumPath((id, index)): AxumPath<(String, usize)>,
    Json(body): Json<StashActionBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let summary = if body.action == "rename" {
        git_engine::rename_stash(
            &state.mutexes,
            &root,
            index,
            body.message.as_deref().unwrap_or(""),
        )
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?
    } else {
        git_engine::apply_stash(
            &state.mutexes,
            &root,
            index,
            &body.action,
            body.restore_index.unwrap_or(false),
        )
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?
    };
    let stashes = git_engine::list_stashes(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "stashes": stashes, "status": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlameQuery {
    path: String,
    sha: Option<String>,
    line_offset: Option<usize>,
    line_limit: Option<usize>,
}

async fn repo_blame(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<BlameQuery>,
) -> ApiResult<git_engine::BlameResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let blame = git_engine::load_blame_slice(
        PathBuf::from(&repo.local_path).as_path(),
        &query.path,
        query.sha.as_deref(),
        query.line_offset.unwrap_or(0),
        query.line_limit.unwrap_or(200),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(blame))
}

async fn repo_events_ws(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    ws: WebSocketUpgrade,
) -> Response {
    let Ok(repo) = state.store.get_repo(DEFAULT_USER_ID, &id) else {
        return err_resp(StatusCode::NOT_FOUND, "Repository not found").into_response();
    };
    let repo_path = PathBuf::from(repo.local_path);
    ws.protocols(["bearer"])
        .on_upgrade(move |socket| handle_repo_ws(socket, repo_path))
}

async fn handle_repo_ws(mut socket: WebSocket, repo_path: PathBuf) {
    let (tx, mut rx) = mpsc::channel::<()>(8);

    let mut debouncer = match new_debouncer(
        Duration::from_millis(200),
        move |res: notify_debouncer_mini::DebounceEventResult| {
            if let Ok(events) = res {
                let relevant = events.iter().any(|ev| {
                    // Windows reports paths with backslashes.
                    let s = ev.path.to_string_lossy().replace('\\', "/");
                    !s.contains("/.git/objects") && !(s.contains("/.git/") && s.ends_with(".lock"))
                });
                if relevant {
                    let _ = tx.try_send(());
                }
            }
        },
    ) {
        Ok(d) => d,
        Err(_) => return,
    };

    if debouncer
        .watcher()
        .watch(&repo_path, RecursiveMode::Recursive)
        .is_err()
    {
        return;
    }

    loop {
        tokio::select! {
            Some(()) = rx.recv() => {
                if socket.send(Message::Text(r#"{"type":"repo_dirty"}"#.into())).await.is_err() {
                    break;
                }
            }
            incoming = socket.recv() => {
                if incoming.is_none() || matches!(incoming, Some(Ok(Message::Close(_))) | Some(Err(_))) {
                    break;
                }
            }
        }
    }
}

async fn delete_account(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    state
        .store
        .delete_user_account(DEFAULT_USER_ID)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    Ok(Json(json!({ "deleted": true })))
}

async fn list_hosting(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let accounts = state
        .store
        .list_hosting_accounts(DEFAULT_USER_ID)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "accounts": accounts })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectHostingBody {
    provider: String,
    host_url: Option<String>,
    token: String,
    auth_type: Option<String>,
}

async fn connect_hosting(
    State(state): State<AppState>,
    Json(body): Json<ConnectHostingBody>,
) -> ApiResult<serde_json::Value> {
    let provider = body.provider.trim().to_lowercase();
    let default_host = match provider.as_str() {
        "github" => "https://github.com",
        "gitlab" => "https://gitlab.com",
        "bitbucket" => "https://bitbucket.org",
        "codecommit" => "https://git-codecommit.us-east-1.amazonaws.com",
        _ => return Err(err_resp(StatusCode::BAD_REQUEST, "Unsupported hosting provider")),
    };
    let host_url = body
        .host_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_host);

    let token = body.token.trim();
    if token.is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Access token cannot be empty"));
    }

    let username = hosting::verify_hosting_token(&provider, host_url, token)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;

    let account = state
        .store
        .upsert_hosting_account(
            DEFAULT_USER_ID,
            &provider,
            host_url,
            &username,
            body.auth_type.as_deref().unwrap_or("pat"),
            token,
        )
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(json!({ "account": account })))
}

async fn disconnect_hosting(
    State(state): State<AppState>,
    AxumPath(account_id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    state
        .store
        .delete_hosting_account(DEFAULT_USER_ID, &account_id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct RemoteReposQuery {
    q: Option<String>,
    page: Option<usize>,
}

async fn list_hosting_repos(
    State(state): State<AppState>,
    AxumPath(account_id): AxumPath<String>,
    Query(query): Query<RemoteReposQuery>,
) -> ApiResult<serde_json::Value> {
    let secret = state
        .store
        .get_hosting_account_secret(DEFAULT_USER_ID, &account_id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let repos = hosting::list_remote_repos(&secret, query.q.as_deref(), query.page.unwrap_or(1))
        .await
        .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({ "remoteRepos": repos })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OAuthUrlBody {
    provider: String,
    host_url: String,
    client_id: String,
    redirect_uri: Option<String>,
}

async fn build_oauth_url(Json(body): Json<OAuthUrlBody>) -> ApiResult<serde_json::Value> {
    let cid = body.client_id.trim();
    if cid.is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "OAuth Client ID is required"));
    }
    let host = body.host_url.trim().trim_end_matches('/');
    let redirect = body
        .redirect_uri
        .as_deref()
        .unwrap_or("http://127.0.0.1:57831/oauth/callback");
    let state = uuid::Uuid::new_v4().to_string();
    let enc = |s: &str| {
        s.replace(':', "%3A")
            .replace('/', "%2F")
            .replace(' ', "%20")
    };
    let authorize_url = match body.provider.as_str() {
        "github" => format!(
            "{host}/login/oauth/authorize?client_id={}&redirect_uri={}&scope=repo%20read%3Auser&state={state}",
            enc(cid),
            enc(redirect)
        ),
        "gitlab" => format!(
            "{host}/oauth/authorize?client_id={}&redirect_uri={}&response_type=code&scope=api&state={state}",
            enc(cid),
            enc(redirect)
        ),
        "bitbucket" => format!(
            "https://bitbucket.org/site/oauth2/authorize?client_id={}&response_type=code&redirect_uri={}&state={state}",
            enc(cid),
            enc(redirect)
        ),
        _ => return Err(err_resp(StatusCode::BAD_REQUEST, "OAuth is supported for GitHub, GitLab, and Bitbucket")),
    };
    Ok(Json(json!({ "authorizeUrl": authorize_url, "state": state })))
}

#[derive(Deserialize)]
struct PrDiffQuery {
    path: Option<String>,
}

async fn pr_virtual_diff(
    State(state): State<AppState>,
    AxumPath((id, pr_number)): AxumPath<(String, i64)>,
    Query(query): Query<PrDiffQuery>,
) -> ApiResult<git_engine::PrVirtualDiffResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let prs = state
        .store
        .list_pull_requests(DEFAULT_USER_ID, &repo.id)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let pr = prs
        .into_iter()
        .find(|p| p.provider_pr_number == pr_number)
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Pull request not found"))?;
    let diff = git_engine::compute_pr_virtual_diff(
        PathBuf::from(&repo.local_path).as_path(),
        &pr.target_branch,
        &pr.source_branch,
        query.path.as_deref(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(diff))
}

#[derive(Deserialize)]
struct PrListQuery {
    sync: Option<bool>,
}

async fn list_or_sync_prs(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<PrListQuery>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;

    if query.sync.unwrap_or(false) {
        if let Some(ref remote) = repo.remote_url {
            let accounts = state
                .store
                .list_hosting_accounts(DEFAULT_USER_ID)
                .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
            let matched = accounts
                .into_iter()
                .find(|a| remote.to_ascii_lowercase().contains(&a.provider))
                .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "No matching hosting account connected"))?;
            let secret = state
                .store
                .get_hosting_account_secret(DEFAULT_USER_ID, &matched.id)
                .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
            let (maybe_prs, etag) = hosting::fetch_pull_requests(&secret, &repo.id, remote, None)
                .await
                .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, e))?;
            if let Some(prs) = maybe_prs {
                state
                    .store
                    .upsert_pull_requests(DEFAULT_USER_ID, &repo.id, Some(&secret.id), &prs, etag.as_deref())
                    .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
            }
        }
    }

    let pull_requests = state
        .store
        .list_pull_requests(DEFAULT_USER_ID, &repo.id)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "pullRequests": pull_requests })))
}

#[derive(Deserialize)]
struct CreatePrBody {
    title: String,
    body: Option<String>,
    head: String,
    base: String,
}

async fn create_pr(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<CreatePrBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let remote = repo
        .remote_url
        .as_deref()
        .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "Repository has no remote URL"))?;
    let accounts = state
        .store
        .list_hosting_accounts(DEFAULT_USER_ID)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let matched = accounts
        .into_iter()
        .find(|a| remote.to_ascii_lowercase().contains(&a.provider))
        .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "No matching hosting account connected"))?;
    let secret = state
        .store
        .get_hosting_account_secret(DEFAULT_USER_ID, &matched.id)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let pr = hosting::create_pull_request(
        &secret,
        &repo.id,
        remote,
        &body.title,
        body.body.as_deref().unwrap_or(""),
        &body.head,
        &body.base,
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, e))?;

    state
        .store
        .upsert_pull_requests(DEFAULT_USER_ID, &repo.id, Some(&secret.id), std::slice::from_ref(&pr), None)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(json!({ "pullRequest": pr })))
}

#[derive(Deserialize)]
struct ReviewPrBody {
    action: String,
    body: Option<String>,
}

async fn review_pr(
    State(state): State<AppState>,
    AxumPath((id, pr_number)): AxumPath<(String, i64)>,
    Json(body): Json<ReviewPrBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let remote = repo
        .remote_url
        .as_deref()
        .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "Repository has no remote URL"))?;
    let accounts = state
        .store
        .list_hosting_accounts(DEFAULT_USER_ID)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let matched = accounts
        .into_iter()
        .find(|a| remote.to_ascii_lowercase().contains(&a.provider))
        .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "No matching hosting account connected"))?;
    let secret = state
        .store
        .get_hosting_account_secret(DEFAULT_USER_ID, &matched.id)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let result = hosting::review_pull_request(&secret, remote, pr_number, &body.action, body.body.as_deref())
        .await
        .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({ "result": result })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RebaseBody {
    onto_sha: String,
    todo: Vec<git_engine::RebaseTodoItem>,
}

async fn repo_rebase(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<RebaseBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let result = git_engine::interactive_rebase(&state.mutexes, &root, &body.onto_sha, &body.todo)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "result": result, "status": status })))
}

async fn repo_tree(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<git_engine::WorkingTreeResponse> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let tree = git_engine::list_working_tree(PathBuf::from(&repo.local_path).as_path())
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(tree))
}

async fn repo_submodules_update(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let summary = git_engine::update_submodules(&state.mutexes, &root)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    let tree = git_engine::list_working_tree(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "tree": tree })))
}

async fn repo_worktrees_list(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let worktrees = git_engine::list_worktrees(PathBuf::from(&repo.local_path).as_path())
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "worktrees": worktrees })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddWorktreeBody {
    dest_path: String,
    branch_name: String,
}

async fn repo_worktrees_add(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<AddWorktreeBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let worktrees = git_engine::add_worktree(
        &state.mutexes,
        PathBuf::from(&repo.local_path).as_path(),
        PathBuf::from(body.dest_path.trim()).as_path(),
        &body.branch_name,
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "worktrees": worktrees })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoveWorktreeBody {
    path: String,
}

async fn repo_worktrees_remove(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<RemoveWorktreeBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let worktrees = git_engine::remove_worktree(
        &state.mutexes,
        PathBuf::from(&repo.local_path).as_path(),
        PathBuf::from(body.path.trim()).as_path(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "worktrees": worktrees })))
}

async fn get_capabilities(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    Ok(Json(json!({
        "folderPicker": state.folder_picker.is_some(),
        "platform": std::env::consts::OS,
    })))
}

async fn pick_folder(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let Some(picker) = state.folder_picker.clone() else {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "Native folder picker is only available in desktop mode",
        ));
    };
    let path = tokio::task::spawn_blocking(move || picker())
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "path": path })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenExternalBody {
    path: String,
    tool: String,
}

async fn open_external(Json(body): Json<OpenExternalBody>) -> ApiResult<serde_json::Value> {
    let p = body.path.clone();
    let t = body.tool.clone();
    let msg = tokio::task::spawn_blocking(move || git_engine::open_external_tool(&p, &t))
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "summary": msg })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileOpBody {
    action: String,
    path: String,
    target: Option<String>,
    sha: Option<String>,
}

async fn repo_file_op(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<FileOpBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let root = PathBuf::from(&repo.local_path);
    let summary = git_engine::run_file_op(
        &state.mutexes,
        &root,
        &body.action,
        &body.path,
        body.target.as_deref(),
        body.sha.as_deref(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    let status = git_engine::get_status(&root)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "summary": summary, "status": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawFileQuery {
    path: String,
    sha: Option<String>,
}

async fn repo_raw_file(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<RawFileQuery>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let content = git_engine::read_raw_file(
        PathBuf::from(&repo.local_path).as_path(),
        &query.path,
        query.sha.as_deref(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "content": content })))
}

async fn repo_git_config(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let config = git_engine::get_repo_git_config(PathBuf::from(&repo.local_path).as_path())
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "config": config })))
}

async fn repo_git_config_update(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<git_engine::RepoGitConfig>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let config = git_engine::update_repo_git_config(
        &state.mutexes,
        PathBuf::from(&repo.local_path).as_path(),
        &body,
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "config": config })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProbeGitBody {
    git_path: Option<String>,
}

async fn probe_git(Json(body): Json<ProbeGitBody>) -> ApiResult<serde_json::Value> {
    let probe = git_engine::probe_git_environment(body.git_path.as_deref()).await;
    Ok(Json(json!({ "probe": probe })))
}

async fn probe_ai() -> ApiResult<serde_json::Value> {
    let probe = git_engine::probe_ai_clis().await;
    Ok(Json(json!({ "probe": probe })))
}

async fn global_git_config() -> ApiResult<serde_json::Value> {
    let config = git_engine::get_global_git_config()
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "config": config })))
}

async fn global_git_config_update(
    Json(body): Json<git_engine::GlobalGitConfig>,
) -> ApiResult<serde_json::Value> {
    let config = git_engine::update_global_git_config(&body)
        .await
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "config": config })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunCustomToolBody {
    target_path: String,
    repo_id: Option<String>,
    command: String,
    arguments: Option<String>,
}

async fn run_custom_tool(
    State(state): State<AppState>,
    Json(body): Json<RunCustomToolBody>,
) -> ApiResult<serde_json::Value> {
    let repo_root = body
        .repo_id
        .as_deref()
        .and_then(|rid| state.store.get_repo(DEFAULT_USER_ID, rid).ok())
        .map(|r| PathBuf::from(r.local_path));
    let summary = git_engine::run_custom_external_tool(
        &body.target_path,
        repo_root.as_deref(),
        &body.command,
        body.arguments.as_deref().unwrap_or(""),
    )
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "summary": summary })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiCommitBody {
    provider: Option<String>,
    cli_path: Option<String>,
}

async fn repo_ai_commit_message(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<AiCommitBody>,
) -> ApiResult<serde_json::Value> {
    let repo = state
        .store
        .get_repo(DEFAULT_USER_ID, &id)
        .map_err(|e| err_resp(StatusCode::NOT_FOUND, e))?;
    let message = git_engine::generate_ai_commit_message(
        PathBuf::from(&repo.local_path).as_path(),
        body.provider.as_deref().unwrap_or("claude"),
        body.cli_path.as_deref(),
    )
    .await
    .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "message": message })))
}

async fn list_credentials(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let status = state
        .vault
        .status(&state.store)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "vault": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddCredentialBody {
    target: String,
    username: String,
    kind: Option<String>,
    secret: String,
}

async fn add_credential(
    State(state): State<AppState>,
    Json(body): Json<AddCredentialBody>,
) -> ApiResult<serde_json::Value> {
    let status = state
        .vault
        .add_or_update(
            &state.store,
            &body.target,
            &body.username,
            body.kind.as_deref().unwrap_or("password"),
            &body.secret,
        )
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "vault": status })))
}

async fn delete_credential(
    State(state): State<AppState>,
    AxumPath(cred_id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let status = state
        .vault
        .remove(&state.store, &cred_id)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "vault": status })))
}

async fn clear_credentials(State(state): State<AppState>) -> ApiResult<serde_json::Value> {
    let status = state
        .vault
        .clear_all(&state.store)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "vault": status })))
}

async fn reveal_credential(
    State(state): State<AppState>,
    AxumPath(cred_id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let secret = state
        .vault
        .reveal(&state.store, &cred_id)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "secret": secret })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnlockVaultBody {
    password: String,
}

async fn unlock_credentials(
    State(state): State<AppState>,
    Json(body): Json<UnlockVaultBody>,
) -> ApiResult<serde_json::Value> {
    let status = state
        .vault
        .unlock(&state.store, &body.password)
        .map_err(|e| err_resp(StatusCode::UNAUTHORIZED, e))?;
    Ok(Json(json!({ "vault": status })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfigureMasterPasswordBody {
    current_password: Option<String>,
    new_password: Option<String>,
    ask_on_startup: Option<bool>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub sha256: Option<String>,
    pub offline: bool,
    pub error: Option<String>,
}

fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let base = cleaned.split(['-', '+']).next()?.trim();
    let mut parts = base.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver_tuple(current), parse_semver_tuple(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

pub fn parse_github_release(current_version: &str, body: &serde_json::Value) -> UpdateCheckResult {
    let tag = body
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(current_version);
    let latest_version = tag.trim().trim_start_matches('v').trim_start_matches('V').to_string();
    let release_url = body
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/praveen2git/rsgit/releases/latest")
        .to_string();
    let release_notes = body
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let published_at = body
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let preferred_substr = if cfg!(windows) {
        "win64"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };

    let assets = body.get("assets").and_then(|v| v.as_array());
    let picked = assets.and_then(|list| {
        list.iter()
            .find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .map(|n| n.to_ascii_lowercase().contains(preferred_substr))
                    .unwrap_or(false)
            })
            .or_else(|| list.first())
    });

    let download_url = picked
        .and_then(|a| a.get("browser_download_url"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let asset_name = picked
        .and_then(|a| a.get("name"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let asset_size = picked.and_then(|a| a.get("size")).and_then(|v| v.as_u64());
    let sha256 = picked
        .and_then(|a| a.get("digest"))
        .and_then(|v| v.as_str())
        .map(|d| d.strip_prefix("sha256:").unwrap_or(d).to_string());

    UpdateCheckResult {
        current_version: current_version.to_string(),
        update_available: is_newer_version(current_version, &latest_version),
        latest_version,
        release_url,
        release_notes,
        published_at,
        download_url,
        asset_name,
        asset_size,
        sha256,
        offline: false,
        error: None,
    }
}

#[derive(Deserialize)]
struct UpdateCheckQuery {
    silent: Option<String>,
}

async fn check_updates(Query(q): Query<UpdateCheckQuery>) -> ApiResult<serde_json::Value> {
    let current = env!("CARGO_PKG_VERSION");
    let silent = matches!(q.silent.as_deref(), Some("1") | Some("true"));
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(format!("rsgit/{current}"))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            if silent {
                return Ok(Json(json!({
                    "update": UpdateCheckResult {
                        current_version: current.to_string(),
                        latest_version: current.to_string(),
                        update_available: false,
                        release_url: "https://github.com/praveen2git/rsgit/releases/latest".to_string(),
                        release_notes: String::new(),
                        published_at: None,
                        download_url: None,
                        asset_name: None,
                        asset_size: None,
                        sha256: None,
                        offline: true,
                        error: Some(e.to_string()),
                    }
                })));
            }
            return Err(err_resp(StatusCode::BAD_GATEWAY, format!("HTTP client error: {e}")));
        }
    };

    let resp = client
        .get("https://api.github.com/repos/praveen2git/rsgit/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await;

    let resp = match resp {
        Ok(r) => r,
        Err(e) => {
            if silent {
                return Ok(Json(json!({
                    "update": UpdateCheckResult {
                        current_version: current.to_string(),
                        latest_version: current.to_string(),
                        update_available: false,
                        release_url: "https://github.com/praveen2git/rsgit/releases/latest".to_string(),
                        release_notes: String::new(),
                        published_at: None,
                        download_url: None,
                        asset_name: None,
                        asset_size: None,
                        sha256: None,
                        offline: true,
                        error: Some(e.to_string()),
                    }
                })));
            }
            return Err(err_resp(
                StatusCode::BAD_GATEWAY,
                format!("Could not reach GitHub Releases: {e}"),
            ));
        }
    };

    if !resp.status().is_success() {
        let code = resp.status();
        let msg = format!("GitHub Releases API returned HTTP {}", code.as_u16());
        if silent {
            return Ok(Json(json!({
                "update": UpdateCheckResult {
                    current_version: current.to_string(),
                    latest_version: current.to_string(),
                    update_available: false,
                    release_url: "https://github.com/praveen2git/rsgit/releases/latest".to_string(),
                    release_notes: String::new(),
                    published_at: None,
                    download_url: None,
                    asset_name: None,
                    asset_size: None,
                    sha256: None,
                    offline: true,
                    error: Some(msg),
                }
            })));
        }
        return Err(err_resp(StatusCode::BAD_GATEWAY, msg));
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, format!("Invalid release JSON: {e}")))?;
    Ok(Json(json!({ "update": parse_github_release(current, &body) })))
}

async fn configure_master_password(
    State(state): State<AppState>,
    Json(body): Json<ConfigureMasterPasswordBody>,
) -> ApiResult<serde_json::Value> {
    let status = state
        .vault
        .configure_master_password(
            &state.store,
            body.current_password.as_deref(),
            body.new_password.as_deref(),
            body.ask_on_startup.unwrap_or(false),
        )
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "vault": status })))
}
