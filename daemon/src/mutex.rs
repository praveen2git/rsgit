use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

/// Per-repository mutex registry keyed by canonical repository path so multiple
/// open repository tabs never serialize against each other.
#[derive(Clone, Default)]
pub struct RepoMutexRegistry {
    locks: Arc<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>>,
}

impl RepoMutexRegistry {
    pub async fn lock_for(&self, repo_path: &Path) -> Arc<Mutex<()>> {
        let canonical = std::fs::canonicalize(repo_path).unwrap_or_else(|_| repo_path.to_path_buf());
        let mut map = self.locks.lock().await;
        map.entry(canonical)
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }
}

/// Briefly retries read operations if a concurrent external or internal git write
/// temporarily holds `.git/index.lock`.
pub async fn retry_on_index_lock<T, E, F>(mut op: F) -> Result<T, E>
where
    F: FnMut() -> Result<T, E>,
    E: std::fmt::Display,
{
    const MAX_ATTEMPTS: usize = 5;
    for attempt in 0..MAX_ATTEMPTS {
        match op() {
            Ok(val) => return Ok(val),
            Err(err) => {
                let msg = err.to_string();
                if attempt + 1 < MAX_ATTEMPTS && msg.contains("index.lock") {
                    tokio::time::sleep(Duration::from_millis(30 * (attempt as u64 + 1))).await;
                    continue;
                }
                return Err(err);
            }
        }
    }
    unreachable!()
}
