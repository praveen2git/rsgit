use crate::crypto::{
    decrypt_with_key, derive_master_key, encrypt_with_key, load_or_create_local_key,
    random_bytes_16, EncryptedBlob,
};
use crate::store::{Store, DEFAULT_USER_ID};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

const VAULT_META_KEY: &str = "hl.vault.meta";
const VAULT_BLOB_KEY: &str = "hl.vault.blob";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultMeta {
    pub has_master_password: bool,
    pub ask_on_startup: bool,
    pub salt_hex: String,
    pub verifier_blob: Option<EncryptedBlob>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultCredentialRecord {
    pub id: String,
    pub target: String,
    pub username: String,
    pub kind: String,
    pub secret: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultCredentialView {
    pub id: String,
    pub target: String,
    pub username: String,
    pub kind: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatusView {
    pub locked: bool,
    pub has_master_password: bool,
    pub ask_on_startup: bool,
    pub credentials: Vec<VaultCredentialView>,
}

#[derive(Clone)]
pub struct CredentialVault {
    db_path: PathBuf,
    unlocked_key: Arc<Mutex<Option<[u8; 32]>>>,
}

impl CredentialVault {
    pub fn new(db_path: PathBuf) -> Self {
        Self {
            db_path,
            unlocked_key: Arc::new(Mutex::new(None)),
        }
    }

    fn load_meta(&self, store: &Store) -> Result<VaultMeta, String> {
        let settings = store.get_ui_settings(DEFAULT_USER_ID)?;
        if let Some(raw) = settings.get(VAULT_META_KEY) {
            if let Ok(meta) = serde_json::from_value::<VaultMeta>(raw.clone()) {
                return Ok(meta);
            }
        }
        Ok(VaultMeta {
            has_master_password: false,
            ask_on_startup: false,
            salt_hex: hex::encode(random_bytes_16()),
            verifier_blob: None,
        })
    }

    fn save_vault_state(
        &self,
        store: &Store,
        meta: &VaultMeta,
        blob: Option<&EncryptedBlob>,
    ) -> Result<(), String> {
        let mut entries = BTreeMap::new();
        entries.insert(
            VAULT_META_KEY.to_string(),
            serde_json::to_value(meta).map_err(|e| e.to_string())?,
        );
        if let Some(b) = blob {
            entries.insert(
                VAULT_BLOB_KEY.to_string(),
                serde_json::to_value(b).map_err(|e| e.to_string())?,
            );
        }
        store.update_ui_settings(DEFAULT_USER_ID, &entries)?;
        Ok(())
    }

    fn active_key(&self, store: &Store) -> Result<(VaultMeta, [u8; 32]), String> {
        let meta = self.load_meta(store)?;
        if !meta.has_master_password {
            let key = load_or_create_local_key(&self.db_path)?;
            return Ok((meta, key));
        }
        let guard = self.unlocked_key.lock().map_err(|e| e.to_string())?;
        if let Some(key) = *guard {
            Ok((meta, key))
        } else {
            Err("Credential vault is locked. Enter master password to unlock.".to_string())
        }
    }

    fn load_records(&self, store: &Store) -> Result<(VaultMeta, [u8; 32], Vec<VaultCredentialRecord>), String> {
        let (meta, key) = self.active_key(store)?;
        let settings = store.get_ui_settings(DEFAULT_USER_ID)?;
        let Some(raw_blob) = settings.get(VAULT_BLOB_KEY) else {
            return Ok((meta, key, Vec::new()));
        };
        let blob: EncryptedBlob =
            serde_json::from_value(raw_blob.clone()).map_err(|e| e.to_string())?;
        let plain = decrypt_with_key(&key, &blob)?;
        let records: Vec<VaultCredentialRecord> =
            serde_json::from_slice(&plain).map_err(|e| e.to_string())?;
        Ok((meta, key, records))
    }

    fn persist_records(
        &self,
        store: &Store,
        meta: &VaultMeta,
        key: &[u8; 32],
        records: &[VaultCredentialRecord],
    ) -> Result<(), String> {
        let plain = serde_json::to_vec(records).map_err(|e| e.to_string())?;
        let kdf = if meta.has_master_password { "pbkdf2" } else { "local" };
        let blob = encrypt_with_key(key, &plain, meta.salt_hex.clone(), kdf);
        self.save_vault_state(store, meta, Some(&blob))
    }

    pub fn status(&self, store: &Store) -> Result<VaultStatusView, String> {
        let meta = self.load_meta(store)?;
        if meta.has_master_password {
            let locked = self
                .unlocked_key
                .lock()
                .map_err(|e| e.to_string())?
                .is_none();
            if locked {
                return Ok(VaultStatusView {
                    locked: true,
                    has_master_password: true,
                    ask_on_startup: meta.ask_on_startup,
                    credentials: Vec::new(),
                });
            }
        }
        let (_, _, records) = self.load_records(store)?;
        Ok(VaultStatusView {
            locked: false,
            has_master_password: meta.has_master_password,
            ask_on_startup: meta.ask_on_startup,
            credentials: records
                .into_iter()
                .map(|r| VaultCredentialView {
                    id: r.id,
                    target: r.target,
                    username: r.username,
                    kind: r.kind,
                    created_at: r.created_at,
                })
                .collect(),
        })
    }

    pub fn unlock(&self, store: &Store, password: &str) -> Result<VaultStatusView, String> {
        let meta = self.load_meta(store)?;
        if !meta.has_master_password {
            return self.status(store);
        }
        let key = derive_master_key(password, &meta.salt_hex)?;
        if let Some(v) = &meta.verifier_blob {
            let plain = decrypt_with_key(&key, v)
                .map_err(|_| "Incorrect master password".to_string())?;
            if plain != b"rsgit-vault-ok" {
                return Err("Incorrect master password".to_string());
            }
        } else {
            let settings = store.get_ui_settings(DEFAULT_USER_ID)?;
            if let Some(raw_blob) = settings.get(VAULT_BLOB_KEY) {
                let blob: EncryptedBlob =
                    serde_json::from_value(raw_blob.clone()).map_err(|e| e.to_string())?;
                decrypt_with_key(&key, &blob)
                    .map_err(|_| "Incorrect master password".to_string())?;
            }
        }
        *self.unlocked_key.lock().map_err(|e| e.to_string())? = Some(key);
        self.status(store)
    }

    pub fn add_or_update(
        &self,
        store: &Store,
        target: &str,
        username: &str,
        kind: &str,
        secret: &str,
    ) -> Result<VaultStatusView, String> {
        let t = target.trim();
        let u = username.trim();
        if t.is_empty() || secret.is_empty() {
            return Err("Credential target and secret are required".to_string());
        }
        let (meta, key, mut records) = self.load_records(store)?;
        let kind_clean = if kind.trim().is_empty() { "password" } else { kind.trim() };
        if let Some(existing) = records.iter_mut().find(|r| r.target == t && r.username == u) {
            existing.secret = secret.to_string();
            existing.kind = kind_clean.to_string();
        } else {
            records.push(VaultCredentialRecord {
                id: uuid::Uuid::new_v4().to_string(),
                target: t.to_string(),
                username: u.to_string(),
                kind: kind_clean.to_string(),
                secret: secret.to_string(),
                created_at: chrono_now_iso(),
            });
        }
        self.persist_records(store, &meta, &key, &records)?;
        self.status(store)
    }

    pub fn reveal(&self, store: &Store, id: &str) -> Result<String, String> {
        let (_, _, records) = self.load_records(store)?;
        records
            .into_iter()
            .find(|r| r.id == id)
            .map(|r| r.secret)
            .ok_or_else(|| "Credential not found".to_string())
    }

    pub fn remove(&self, store: &Store, id: &str) -> Result<VaultStatusView, String> {
        let (meta, key, mut records) = self.load_records(store)?;
        records.retain(|r| r.id != id);
        self.persist_records(store, &meta, &key, &records)?;
        self.status(store)
    }

    pub fn clear_all(&self, store: &Store) -> Result<VaultStatusView, String> {
        let (meta, key, _) = self.load_records(store)?;
        self.persist_records(store, &meta, &key, &[])?;
        self.status(store)
    }

    pub fn configure_master_password(
        &self,
        store: &Store,
        current_password: Option<&str>,
        new_password: Option<&str>,
        ask_on_startup: bool,
    ) -> Result<VaultStatusView, String> {
        let mut old_meta = self.load_meta(store)?;
        if new_password.is_none() {
            if !old_meta.has_master_password {
                return Err("Master password is not enabled".to_string());
            }
            let _ = self.active_key(store)?;
            old_meta.ask_on_startup = ask_on_startup;
            self.save_vault_state(store, &old_meta, None)?;
            return self.status(store);
        }

        if old_meta.has_master_password {
            let cur = current_password.unwrap_or("");
            if cur.is_empty() {
                return Err("Current master password is required".to_string());
            }
            self.unlock(store, cur)?;
        }
        let (_, _, records) = self.load_records(store)?;

        let new_pw = new_password.unwrap_or("").trim();
        let next_salt = hex::encode(random_bytes_16());
        let (next_meta, next_key) = if new_pw.is_empty() {
            let local_key = load_or_create_local_key(&self.db_path)?;
            *self.unlocked_key.lock().map_err(|e| e.to_string())? = None;
            (
                VaultMeta {
                    has_master_password: false,
                    ask_on_startup: false,
                    salt_hex: next_salt,
                    verifier_blob: None,
                },
                local_key,
            )
        } else {
            let derived = derive_master_key(new_pw, &next_salt)?;
            let verifier = encrypt_with_key(&derived, b"rsgit-vault-ok", next_salt.clone(), "pbkdf2");
            *self.unlocked_key.lock().map_err(|e| e.to_string())? = Some(derived);
            (
                VaultMeta {
                    has_master_password: true,
                    ask_on_startup,
                    salt_hex: next_salt,
                    verifier_blob: Some(verifier),
                },
                derived,
            )
        };
        self.persist_records(store, &next_meta, &next_key, &records)?;
        self.status(store)
    }
}

fn chrono_now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}
