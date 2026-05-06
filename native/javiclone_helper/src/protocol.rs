use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FlowKind {
    DiskToImage,
    ImageToDisk,
    DiskToDisk,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiskScheme {
    Gpt,
    Mbr,
    Apfs,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiskKind {
    Basic,
    Dynamic,
    StorageSpace,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SupportedOs {
    Windows,
    Macos,
    Linux,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum JobStatus {
    Queued,
    Validating,
    Snapshotting,
    Reading,
    Writing,
    Verifying,
    Completed,
    Failed,
    Canceled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartitionSummary {
    pub index: u32,
    pub device_path: String,
    pub name: String,
    pub r#type: String,
    pub file_system: String,
    pub size_bytes: u64,
    pub offset_bytes: u64,
    pub is_bootable: bool,
    pub is_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskSummary {
    pub id: String,
    pub device_path: String,
    pub raw_device_path: Option<String>,
    pub model: String,
    pub serial: String,
    pub size_bytes: u64,
    pub system: SupportedOs,
    pub scheme: DiskScheme,
    pub kind: DiskKind,
    pub is_system_disk: bool,
    pub is_boot_disk: bool,
    pub is_removable: bool,
    pub is_writable: bool,
    pub is_bit_locker_protected: bool,
    pub warnings: Vec<String>,
    pub partitions: Vec<PartitionSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptionSettings {
    pub enabled: bool,
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClonePlan {
    pub flow: FlowKind,
    pub source_disk_id: Option<String>,
    pub target_disk_id: Option<String>,
    pub image_path: Option<String>,
    pub image_output_path: Option<String>,
    pub expand_target: bool,
    pub compression_level: String,
    pub encryption: EncryptionSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagePartitionEntry {
    pub index: u32,
    pub name: String,
    pub r#type: String,
    pub file_system: String,
    pub size_bytes: u64,
    pub offset_bytes: u64,
    pub payload_path: Option<String>,
    pub checksum_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageManifest {
    pub schema_version: u32,
    pub app_version: String,
    pub created_at: String,
    pub source: ManifestSource,
    pub encryption: ManifestEncryption,
    pub compression: ManifestCompression,
    pub partitions: Vec<ImagePartitionEntry>,
    pub whole_disk_payload_path: Option<String>,
    pub whole_disk_checksum_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestSource {
    pub disk_id: String,
    pub model: String,
    pub serial: String,
    pub system: SupportedOs,
    pub scheme: DiskScheme,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEncryption {
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestCompression {
    pub algorithm: String,
    pub level: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperInspectResult {
    pub manifest: ImageManifest,
    pub layout: DiskSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperJobInput {
    pub plan: ClonePlan,
    pub disks: Vec<DiskSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub kind: &'static str,
    pub status: JobStatus,
    pub message: String,
    pub progress_percent: Option<u8>,
    pub log_line: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultEvent {
    pub kind: &'static str,
    pub status: JobStatus,
    pub message: String,
    pub error: Option<String>,
    pub result: Option<BTreeMap<String, String>>,
}
