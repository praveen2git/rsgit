use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

pub const DEFAULT_USER_ID: &str = "00000000-0000-4000-8000-000000000001";

#[derive(Clone)]
pub struct Store {
    conn: Arc<Mutex<Connection>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoGroup {
    pub id: String,
    pub name: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferences {
    pub startup_window: String,
    pub git_path: String,
    pub ssh_client: String,
    pub diff_layout: String,
    pub diff_word_wrap: bool,
    pub move_detection: bool,
    pub theme: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub id: String,
    pub group_id: Option<String>,
    pub name: String,
    pub local_path: String,
    pub remote_url: Option<String>,
    pub default_branch: String,
    pub is_favorite: bool,
    pub last_opened_at: Option<String>,
}

/// Public projection of a hosting account - token_secret is NEVER serialized to clients.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostingAccountView {
    pub id: String,
    pub provider: String,
    pub host_url: String,
    pub username: String,
    pub auth_type: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct HostingAccountSecret {
    pub id: String,
    pub provider: String,
    pub host_url: String,
    pub username: String,
    pub token_secret: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestItem {
    pub id: String,
    pub repository_id: String,
    pub hosting_account_id: Option<String>,
    pub provider_pr_number: i64,
    pub title: String,
    pub author_handle: String,
    pub source_branch: String,
    pub target_branch: String,
    pub merge_base_sha: Option<String>,
    pub status: String,
    pub html_url: String,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartLinkRecord {
    pub id: String,
    pub slug: String,
    pub commit_sha: String,
    pub branch_name: Option<String>,
    pub omit_remote_url: bool,
    pub remote_url: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionRecord {
    pub plan_tier: String,
    pub status: String,
    pub amount_cents: i64,
    pub currency: String,
    pub current_period_end: Option<String>,
}

impl Store {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;",
        )
        .map_err(|e| e.to_string())?;

        let store = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        store.migrate()?;
        Ok(store)
    }

    fn migrate(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
               version TEXT PRIMARY KEY,
               applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
             );",
        )
        .map_err(|e| e.to_string())?;

        let applied: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = '001_init'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);

        if applied == 0 {
            conn.execute_batch(include_str!("../migrations/001_init.sql"))
                .map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT INTO schema_migrations (version) VALUES ('001_init')",
                [],
            )
            .map_err(|e| e.to_string())?;
        }

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS ui_settings (
               user_id TEXT NOT NULL,
               key TEXT NOT NULL,
               value TEXT NOT NULL,
               updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
               PRIMARY KEY (user_id, key),
               FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
             );",
        )
        .map_err(|e| e.to_string())?;

        drop(conn);
        self.ensure_user(DEFAULT_USER_ID, "local@workbench.invalid", "Local Developer")?;
        Ok(())
    }

    pub fn ensure_user(
        &self,
        user_id: &str,
        email: &str,
        display_name: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO users (id, email, display_name) VALUES (?1, ?2, ?3)",
            params![user_id, email, display_name],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO user_preferences (id, user_id) VALUES (?1, ?2)",
            params![uuid::Uuid::new_v4().to_string(), user_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_user_account(&self, user_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let affected = conn
            .execute("DELETE FROM users WHERE id = ?1", params![user_id])
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("User not found".to_string());
        }
        Ok(())
    }

    pub fn list_repos(
        &self,
        user_id: &str,
        q: Option<&str>,
    ) -> Result<(Vec<RepoGroup>, Vec<Repository>), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let mut group_stmt = conn
            .prepare(
                "SELECT id, name, sort_order FROM repo_groups
                 WHERE user_id = ?1 ORDER BY sort_order ASC, name ASC",
            )
            .map_err(|e| e.to_string())?;
        let groups = group_stmt
            .query_map(params![user_id], |row| {
                Ok(RepoGroup {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    sort_order: row.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let mut repo_stmt = conn
            .prepare(
                "SELECT id, group_id, name, local_path, remote_url, default_branch, is_favorite, last_opened_at
                 FROM repositories
                 WHERE user_id = ?1
                 ORDER BY is_favorite DESC, last_opened_at DESC, name ASC",
            )
            .map_err(|e| e.to_string())?;

        let q_lower = q.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
        let repos = repo_stmt
            .query_map(params![user_id], |row| {
                Ok(Repository {
                    id: row.get(0)?,
                    group_id: row.get(1)?,
                    name: row.get(2)?,
                    local_path: row.get(3)?,
                    remote_url: row.get(4)?,
                    default_branch: row.get(5)?,
                    is_favorite: row.get::<_, i64>(6)? != 0,
                    last_opened_at: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
            .into_iter()
            .filter(|r| match &q_lower {
                Some(term) => {
                    r.name.to_lowercase().contains(term)
                        || r.local_path.to_lowercase().contains(term)
                }
                None => true,
            })
            .collect();

        Ok((groups, repos))
    }

    pub fn register_repo(
        &self,
        user_id: &str,
        local_path: &str,
        name: &str,
        remote_url: Option<&str>,
        default_branch: &str,
        group_id: Option<&str>,
    ) -> Result<Repository, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO repositories (id, user_id, group_id, name, local_path, remote_url, default_branch, last_opened_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
             ON CONFLICT(user_id, local_path) DO UPDATE SET
               name = excluded.name,
               remote_url = COALESCE(excluded.remote_url, repositories.remote_url),
               last_opened_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![id, user_id, group_id, name, local_path, remote_url, default_branch],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT id, group_id, name, local_path, remote_url, default_branch, is_favorite, last_opened_at
             FROM repositories WHERE user_id = ?1 AND local_path = ?2",
            params![user_id, local_path],
            |row| {
                Ok(Repository {
                    id: row.get(0)?,
                    group_id: row.get(1)?,
                    name: row.get(2)?,
                    local_path: row.get(3)?,
                    remote_url: row.get(4)?,
                    default_branch: row.get(5)?,
                    is_favorite: row.get::<_, i64>(6)? != 0,
                    last_opened_at: row.get(7)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn get_repo(&self, user_id: &str, repo_id: &str) -> Result<Repository, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, group_id, name, local_path, remote_url, default_branch, is_favorite, last_opened_at
             FROM repositories WHERE user_id = ?1 AND id = ?2",
            params![user_id, repo_id],
            |row| {
                Ok(Repository {
                    id: row.get(0)?,
                    group_id: row.get(1)?,
                    name: row.get(2)?,
                    local_path: row.get(3)?,
                    remote_url: row.get(4)?,
                    default_branch: row.get(5)?,
                    is_favorite: row.get::<_, i64>(6)? != 0,
                    last_opened_at: row.get(7)?,
                })
            },
        )
        .map_err(|_| "Repository not found".to_string())
    }

    pub fn remove_repo(&self, user_id: &str, repo_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let affected = conn
            .execute(
                "DELETE FROM repositories WHERE user_id = ?1 AND id = ?2",
                params![user_id, repo_id],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("Repository not found".to_string());
        }
        Ok(())
    }

    pub fn create_group(&self, user_id: &str, name: &str) -> Result<RepoGroup, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Group name cannot be empty".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let next_order: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM repo_groups WHERE user_id = ?1",
                params![user_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        conn.execute(
            "INSERT INTO repo_groups (id, user_id, name, sort_order) VALUES (?1, ?2, ?3, ?4)",
            params![id, user_id, trimmed, next_order],
        )
        .map_err(|e| e.to_string())?;
        Ok(RepoGroup {
            id,
            name: trimmed.to_string(),
            sort_order: next_order,
        })
    }

    pub fn update_repo(
        &self,
        user_id: &str,
        repo_id: &str,
        is_favorite: Option<bool>,
        group_id: Option<Option<&str>>,
    ) -> Result<Repository, String> {
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            if let Some(fav) = is_favorite {
                conn.execute(
                    "UPDATE repositories SET is_favorite = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ?2 AND id = ?3",
                    params![if fav { 1 } else { 0 }, user_id, repo_id],
                )
                .map_err(|e| e.to_string())?;
            }
            if let Some(gid) = group_id {
                conn.execute(
                    "UPDATE repositories SET group_id = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ?2 AND id = ?3",
                    params![gid, user_id, repo_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        self.get_repo(user_id, repo_id)
    }

    pub fn get_preferences(&self, user_id: &str) -> Result<UserPreferences, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT startup_window, git_path, ssh_client, diff_layout, diff_word_wrap, move_detection, theme
             FROM user_preferences WHERE user_id = ?1",
            params![user_id],
            |row| {
                Ok(UserPreferences {
                    startup_window: row.get(0)?,
                    git_path: row.get(1)?,
                    ssh_client: row.get(2)?,
                    diff_layout: row.get(3)?,
                    diff_word_wrap: row.get::<_, i64>(4)? != 0,
                    move_detection: row.get::<_, i64>(5)? != 0,
                    theme: row.get(6)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn update_preferences(
        &self,
        user_id: &str,
        prefs: &UserPreferences,
    ) -> Result<UserPreferences, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE user_preferences SET
               startup_window = ?1,
               git_path = ?2,
               ssh_client = ?3,
               diff_layout = ?4,
               diff_word_wrap = ?5,
               move_detection = ?6,
               theme = ?7,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE user_id = ?8",
            params![
                prefs.startup_window,
                prefs.git_path,
                prefs.ssh_client,
                prefs.diff_layout,
                if prefs.diff_word_wrap { 1 } else { 0 },
                if prefs.move_detection { 1 } else { 0 },
                prefs.theme,
                user_id,
            ],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);
        self.get_preferences(user_id)
    }

    pub fn get_ui_settings(
        &self,
        user_id: &str,
    ) -> Result<BTreeMap<String, serde_json::Value>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT key, value FROM ui_settings WHERE user_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![user_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let mut out = BTreeMap::new();
        for row in rows {
            let (k, raw) = row.map_err(|e| e.to_string())?;
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                out.insert(k, parsed);
            }
        }
        Ok(out)
    }

    pub fn update_ui_settings(
        &self,
        user_id: &str,
        entries: &BTreeMap<String, serde_json::Value>,
    ) -> Result<BTreeMap<String, serde_json::Value>, String> {
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            for (k, v) in entries {
                if v.is_null() {
                    conn.execute(
                        "DELETE FROM ui_settings WHERE user_id = ?1 AND key = ?2",
                        params![user_id, k],
                    )
                    .map_err(|e| e.to_string())?;
                } else {
                    let json_str = serde_json::to_string(v).map_err(|e| e.to_string())?;
                    conn.execute(
                        "INSERT INTO ui_settings (user_id, key, value, updated_at)
                         VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                         ON CONFLICT(user_id, key) DO UPDATE SET
                           value = excluded.value,
                           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                        params![user_id, k, json_str],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        self.get_ui_settings(user_id)
    }

    pub fn list_hosting_accounts(&self, user_id: &str) -> Result<Vec<HostingAccountView>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, provider, host_url, username, auth_type, status, created_at
                 FROM hosting_accounts WHERE user_id = ?1 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![user_id], |row| {
                Ok(HostingAccountView {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    host_url: row.get(2)?,
                    username: row.get(3)?,
                    auth_type: row.get(4)?,
                    status: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_hosting_account(
        &self,
        user_id: &str,
        provider: &str,
        host_url: &str,
        username: &str,
        auth_type: &str,
        token_secret: &str,
    ) -> Result<HostingAccountView, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO hosting_accounts (id, user_id, provider, host_url, username, auth_type, token_secret, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active')
             ON CONFLICT(user_id, provider, host_url, username) DO UPDATE SET
               auth_type = excluded.auth_type,
               token_secret = excluded.token_secret,
               status = 'active',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![id, user_id, provider, host_url, username, auth_type, token_secret],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT id, provider, host_url, username, auth_type, status, created_at
             FROM hosting_accounts
             WHERE user_id = ?1 AND provider = ?2 AND host_url = ?3 AND username = ?4",
            params![user_id, provider, host_url, username],
            |row| {
                Ok(HostingAccountView {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    host_url: row.get(2)?,
                    username: row.get(3)?,
                    auth_type: row.get(4)?,
                    status: row.get(5)?,
                    created_at: row.get(6)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn get_hosting_account_secret(
        &self,
        user_id: &str,
        account_id: &str,
    ) -> Result<HostingAccountSecret, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, provider, host_url, username, token_secret
             FROM hosting_accounts WHERE user_id = ?1 AND id = ?2",
            params![user_id, account_id],
            |row| {
                Ok(HostingAccountSecret {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    host_url: row.get(2)?,
                    username: row.get(3)?,
                    token_secret: row.get(4)?,
                })
            },
        )
        .map_err(|_| "Hosting account not found".to_string())
    }

    pub fn delete_hosting_account(&self, user_id: &str, account_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let affected = conn
            .execute(
                "DELETE FROM hosting_accounts WHERE user_id = ?1 AND id = ?2",
                params![user_id, account_id],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("Hosting account not found".to_string());
        }
        Ok(())
    }

    pub fn list_pull_requests(
        &self,
        user_id: &str,
        repo_id: &str,
    ) -> Result<Vec<PullRequestItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, repository_id, hosting_account_id, provider_pr_number, title,
                        author_handle, source_branch, target_branch, merge_base_sha, status, html_url, synced_at
                 FROM pull_requests_cache
                 WHERE user_id = ?1 AND repository_id = ?2
                 ORDER BY provider_pr_number DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![user_id, repo_id], |row| {
                Ok(PullRequestItem {
                    id: row.get(0)?,
                    repository_id: row.get(1)?,
                    hosting_account_id: row.get(2)?,
                    provider_pr_number: row.get(3)?,
                    title: row.get(4)?,
                    author_handle: row.get(5)?,
                    source_branch: row.get(6)?,
                    target_branch: row.get(7)?,
                    merge_base_sha: row.get(8)?,
                    status: row.get(9)?,
                    html_url: row.get(10)?,
                    synced_at: row.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_pull_requests(
        &self,
        user_id: &str,
        repo_id: &str,
        hosting_account_id: Option<&str>,
        prs: &[PullRequestItem],
        etag: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        for pr in prs {
            conn.execute(
                "INSERT INTO pull_requests_cache (
                   id, user_id, repository_id, hosting_account_id, provider_pr_number,
                   title, author_handle, source_branch, target_branch, merge_base_sha,
                   status, html_url, etag, synced_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                 ON CONFLICT(repository_id, provider_pr_number) DO UPDATE SET
                   title = excluded.title,
                   status = excluded.status,
                   merge_base_sha = excluded.merge_base_sha,
                   etag = COALESCE(excluded.etag, pull_requests_cache.etag),
                   synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                params![
                    pr.id,
                    user_id,
                    repo_id,
                    hosting_account_id,
                    pr.provider_pr_number,
                    pr.title,
                    pr.author_handle,
                    pr.source_branch,
                    pr.target_branch,
                    pr.merge_base_sha,
                    pr.status,
                    pr.html_url,
                    etag
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn create_smart_link(
        &self,
        user_id: &str,
        repo_id: Option<&str>,
        commit_sha: &str,
        branch_name: Option<&str>,
        omit_remote_url: bool,
        remote_url: Option<&str>,
    ) -> Result<SmartLinkRecord, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let slug = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
        let stored_remote = if omit_remote_url { None } else { remote_url };

        conn.execute(
            "INSERT INTO smart_links (id, user_id, repository_id, slug, commit_sha, branch_name, omit_remote_url, remote_url)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                id,
                user_id,
                repo_id,
                slug,
                commit_sha,
                branch_name,
                if omit_remote_url { 1 } else { 0 },
                stored_remote
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT id, slug, commit_sha, branch_name, omit_remote_url, remote_url, created_at
             FROM smart_links WHERE id = ?1",
            params![id],
            |row| {
                Ok(SmartLinkRecord {
                    id: row.get(0)?,
                    slug: row.get(1)?,
                    commit_sha: row.get(2)?,
                    branch_name: row.get(3)?,
                    omit_remote_url: row.get::<_, i64>(4)? != 0,
                    remote_url: row.get(5)?,
                    created_at: row.get(6)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn resolve_smart_link(&self, slug: &str) -> Result<SmartLinkRecord, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, slug, commit_sha, branch_name, omit_remote_url, remote_url, created_at
             FROM smart_links WHERE slug = ?1",
            params![slug],
            |row| {
                Ok(SmartLinkRecord {
                    id: row.get(0)?,
                    slug: row.get(1)?,
                    commit_sha: row.get(2)?,
                    branch_name: row.get(3)?,
                    omit_remote_url: row.get::<_, i64>(4)? != 0,
                    remote_url: row.get(5)?,
                    created_at: row.get(6)?,
                })
            },
        )
        .map_err(|_| "SmartLink not found".to_string())
    }

    pub fn get_subscription(&self, user_id: &str) -> Result<SubscriptionRecord, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let res = conn.query_row(
            "SELECT plan_tier, status, amount_cents, currency, current_period_end
             FROM subscriptions WHERE user_id = ?1 ORDER BY updated_at DESC LIMIT 1",
            params![user_id],
            |row| {
                Ok(SubscriptionRecord {
                    plan_tier: row.get(0)?,
                    status: row.get(1)?,
                    amount_cents: row.get(2)?,
                    currency: row.get(3)?,
                    current_period_end: row.get(4)?,
                })
            },
        );
        match res {
            Ok(sub) => Ok(sub),
            Err(_) => Ok(SubscriptionRecord {
                plan_tier: "pro".to_string(),
                status: "active".to_string(),
                amount_cents: 0,
                currency: "usd".to_string(),
                current_period_end: None,
            }),
        }
    }

    pub fn record_webhook_event(
        &self,
        provider: &str,
        external_event_id: &str,
        event_type: &str,
    ) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let inserted = conn
            .execute(
                "INSERT OR IGNORE INTO webhook_events (id, provider, external_event_id, event_type)
                 VALUES (?1, ?2, ?3, ?4)",
                params![id, provider, external_event_id, event_type],
            )
            .map_err(|e| e.to_string())?;
        Ok(inserted > 0)
    }

    pub fn upsert_subscription_from_webhook(
        &self,
        user_id: &str,
        stripe_customer_id: &str,
        stripe_subscription_id: &str,
        plan_tier: &str,
        status: &str,
        amount_cents: i64,
        currency: &str,
        current_period_end: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO subscriptions (
               id, user_id, stripe_customer_id, stripe_subscription_id,
               plan_tier, status, amount_cents, currency, current_period_end
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(stripe_subscription_id) DO UPDATE SET
               plan_tier = excluded.plan_tier,
               status = excluded.status,
               amount_cents = excluded.amount_cents,
               current_period_end = excluded.current_period_end,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![
                id,
                user_id,
                stripe_customer_id,
                stripe_subscription_id,
                plan_tier,
                status,
                amount_cents,
                currency,
                current_period_end
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn record_job_dead_letter(&self, job_name: &str, error_message: &str) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "INSERT INTO job_dead_letters (id, job_name, error_message) VALUES (?1, ?2, ?3)",
                params![uuid::Uuid::new_v4().to_string(), job_name, error_message],
            );
        }
    }

    pub fn seed_demo_data(&self) -> Result<(), String> {
        self.ensure_user(DEFAULT_USER_ID, "local@workbench.invalid", "Local Developer")?;
        let _ = self.create_group(DEFAULT_USER_ID, "Demo Projects");
        Ok(())
    }
}
