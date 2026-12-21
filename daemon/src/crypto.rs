use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

type HmacSha256 = Hmac<Sha256>;

const PBKDF2_ITERS: u32 = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedBlob {
    pub v: u8,
    pub salt_hex: String,
    pub nonce_hex: String,
    pub ciphertext_hex: String,
    pub tag_hex: String,
    pub kdf: String,
}

pub fn random_bytes_16() -> [u8; 16] {
    *uuid::Uuid::new_v4().as_bytes()
}

pub fn random_bytes_32() -> [u8; 32] {
    let mut out = [0u8; 32];
    out[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    out[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    out
}

pub fn pbkdf2_hmac_sha256(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(password).expect("hmac accepts any key length");
    mac.update(salt);
    mac.update(&1u32.to_be_bytes());
    let mut u = mac.finalize().into_bytes();
    let mut dk = [0u8; 32];
    dk.copy_from_slice(&u);

    for _ in 1..iterations {
        let mut next = HmacSha256::new_from_slice(password).expect("hmac accepts any key length");
        next.update(&u);
        u = next.finalize().into_bytes();
        for (a, b) in dk.iter_mut().zip(u.iter()) {
            *a ^= *b;
        }
    }
    dk
}

fn subkeys(master: &[u8; 32]) -> ([u8; 32], [u8; 32]) {
    let enc = Sha256::digest([b"rsgit-enc-v1:".as_slice(), master.as_slice()].concat());
    let mac = Sha256::digest([b"rsgit-mac-v1:".as_slice(), master.as_slice()].concat());
    (enc.into(), mac.into())
}

fn xor_keystream(enc_key: &[u8; 32], nonce: &[u8; 16], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut counter: u32 = 0;
    for chunk in data.chunks(32) {
        let mut h = HmacSha256::new_from_slice(enc_key).expect("hmac key");
        h.update(nonce);
        h.update(&counter.to_be_bytes());
        let block = h.finalize().into_bytes();
        for (byte, mask) in chunk.iter().zip(block.iter()) {
            out.push(byte ^ mask);
        }
        counter = counter.wrapping_add(1);
    }
    out
}

fn compute_tag(mac_key: &[u8; 32], nonce: &[u8; 16], ciphertext: &[u8]) -> [u8; 32] {
    let mut h = HmacSha256::new_from_slice(mac_key).expect("hmac key");
    h.update(nonce);
    h.update(ciphertext);
    h.finalize().into_bytes().into()
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn encrypt_with_key(key: &[u8; 32], plaintext: &[u8], salt_hex: String, kdf: &str) -> EncryptedBlob {
    let nonce = random_bytes_16();
    let (enc_key, mac_key) = subkeys(key);
    let ciphertext = xor_keystream(&enc_key, &nonce, plaintext);
    let tag = compute_tag(&mac_key, &nonce, &ciphertext);
    EncryptedBlob {
        v: 1,
        salt_hex,
        nonce_hex: hex::encode(nonce),
        ciphertext_hex: hex::encode(ciphertext),
        tag_hex: hex::encode(tag),
        kdf: kdf.to_string(),
    }
}

pub fn decrypt_with_key(key: &[u8; 32], blob: &EncryptedBlob) -> Result<Vec<u8>, String> {
    let nonce_bytes = hex::decode(&blob.nonce_hex).map_err(|_| "Invalid vault nonce".to_string())?;
    if nonce_bytes.len() != 16 {
        return Err("Invalid vault nonce length".to_string());
    }
    let mut nonce = [0u8; 16];
    nonce.copy_from_slice(&nonce_bytes);
    let ciphertext = hex::decode(&blob.ciphertext_hex).map_err(|_| "Invalid vault payload".to_string())?;
    let expected_tag = hex::decode(&blob.tag_hex).map_err(|_| "Invalid vault tag".to_string())?;

    let (enc_key, mac_key) = subkeys(key);
    let actual_tag = compute_tag(&mac_key, &nonce, &ciphertext);
    if !ct_eq(&actual_tag, &expected_tag) {
        return Err("Invalid master password or corrupted credential vault".to_string());
    }
    Ok(xor_keystream(&enc_key, &nonce, &ciphertext))
}

pub fn derive_master_key(password: &str, salt_hex: &str) -> Result<[u8; 32], String> {
    let salt = hex::decode(salt_hex).map_err(|_| "Invalid KDF salt".to_string())?;
    Ok(pbkdf2_hmac_sha256(password.as_bytes(), &salt, PBKDF2_ITERS))
}

/// Loads or initializes a local 32-byte machine key stored next to the SQLite database.
pub fn load_or_create_local_key(db_path: &Path) -> Result<[u8; 32], String> {
    let dir = db_path.parent().unwrap_or_else(|| Path::new("."));
    let key_path = dir.join(".rsgit-vault.key");
    if key_path.is_file() {
        let raw = std::fs::read_to_string(&key_path).map_err(|e| e.to_string())?;
        let bytes = hex::decode(raw.trim()).map_err(|_| "Corrupt local vault key".to_string())?;
        if bytes.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
    }
    let key = random_bytes_32();
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(&key_path, hex::encode(key)).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_roundtrip_and_tamper_rejection() {
        let salt = hex::encode(random_bytes_16());
        let key = derive_master_key("s3cr3t-pass", &salt).unwrap();
        let mut blob = encrypt_with_key(&key, b"token-12345", salt.clone(), "pbkdf2");
        let plain = decrypt_with_key(&key, &blob).unwrap();
        assert_eq!(plain, b"token-12345");

        let wrong_key = derive_master_key("wrong", &salt).unwrap();
        assert!(decrypt_with_key(&wrong_key, &blob).is_err());

        blob.ciphertext_hex = "00".repeat(11);
        assert!(decrypt_with_key(&key, &blob).is_err());
    }
}
