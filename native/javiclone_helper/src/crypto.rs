use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{anyhow, Context, Result};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptionEnvelope {
    pub algorithm: String,
    pub kdf: String,
    pub salt_b64: String,
    pub nonce_b64: String,
}

fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32]> {
    let argon = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(64 * 1024, 3, 1, Some(32))
            .map_err(|error| anyhow!("No se pudieron configurar los parametros Argon2id: {error}"))?,
    );
    let mut output = [0u8; 32];
    argon
        .hash_password_into(password.as_bytes(), salt, &mut output)
        .map_err(|error| anyhow!("No se pudo derivar la clave de cifrado: {error}"))?;
    Ok(output)
}

pub fn encrypt_file(input_path: &Path, output_path: &Path, password: &str) -> Result<EncryptionEnvelope> {
    let plaintext = fs::read(input_path).with_context(|| format!("No se pudo leer {:?}", input_path))?;

    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce_bytes);

    let key = derive_key(password, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).context("No se pudo inicializar AES-256-GCM")?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
        .map_err(|error| anyhow!("No se pudo cifrar el payload: {error}"))?;

    fs::write(output_path, ciphertext).with_context(|| format!("No se pudo escribir {:?}", output_path))?;

    Ok(EncryptionEnvelope {
        algorithm: "aes-256-gcm".to_string(),
        kdf: "argon2id".to_string(),
        salt_b64: BASE64.encode(salt),
        nonce_b64: BASE64.encode(nonce_bytes),
    })
}

pub fn decrypt_file(input_path: &Path, output_path: &Path, password: &str, envelope: &EncryptionEnvelope) -> Result<()> {
    let ciphertext = fs::read(input_path).with_context(|| format!("No se pudo leer {:?}", input_path))?;
    let salt = BASE64
        .decode(&envelope.salt_b64)
        .context("Salt de cifrado invalido")?;
    let nonce = BASE64
        .decode(&envelope.nonce_b64)
        .context("Nonce de cifrado invalido")?;
    let key = derive_key(password, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).context("No se pudo inicializar AES-256-GCM")?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(&nonce), ciphertext.as_ref())
        .map_err(|error| anyhow!("No se pudo descifrar el payload: {error}"))?;

    fs::write(output_path, plaintext).with_context(|| format!("No se pudo escribir {:?}", output_path))?;
    Ok(())
}
