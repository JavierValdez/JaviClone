use crate::crypto::EncryptionEnvelope;
use crate::protocol::{DiskSummary, HelperInspectResult, ImageManifest};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayloadMetadata {
    pub payload_path: String,
    pub encrypted: bool,
    pub envelope: Option<EncryptionEnvelope>,
}

pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let json = serde_json::to_vec_pretty(value).context("No se pudo serializar JSON")?;
    fs::write(path, json).with_context(|| format!("No se pudo escribir {:?}", path))?;
    Ok(())
}

pub fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T> {
    let bytes = fs::read(path).with_context(|| format!("No se pudo leer {:?}", path))?;
    serde_json::from_slice(&bytes).context("No se pudo parsear JSON")
}

pub fn inspect_image(path: &Path) -> Result<HelperInspectResult> {
    let manifest: ImageManifest = read_json(&path.join("manifest.json"))?;
    let layout: DiskSummary = read_json(&path.join("layout.json"))?;
    Ok(HelperInspectResult { manifest, layout })
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let bytes = fs::read(path).with_context(|| format!("No se pudo leer {:?}", path))?;
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    Ok(hex::encode(hasher.finalize()))
}

pub fn ensure_image_dir(base: &Path) -> Result<PathBuf> {
    if base
        .extension()
        .map(|ext| ext.to_string_lossy().eq_ignore_ascii_case("javiclone"))
        .unwrap_or(false)
    {
        Ok(base.to_path_buf())
    } else {
        Ok(base.join(format!(
            "backup-{}.javiclone",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .context("Reloj del sistema invalido")?
                .as_secs()
        )))
    }
}
