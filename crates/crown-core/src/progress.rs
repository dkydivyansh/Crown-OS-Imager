use serde::{Deserialize, Serialize};

/// Source image selected by the user for flashing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ImageSource {
    LocalFile {
        path: String,
        #[serde(default)]
        skip_pre_verify: bool,
    },
    CatalogUrl {
        url: String,
        #[serde(default)]
        mirror_url: Option<String>,
        sha256: Option<String>,
    },
}

/// Request payload sent to the elevated `crown-flasher` sidecar.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FlashRequest {
    pub source: ImageSource,
    pub target_device_path: String,
    pub expected_sha256: Option<String>,
    pub verify_after_write: bool,
    pub eject_after_write: bool,
}

/// High-level phase reported during a flash job.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FlashPhase {
    Preparing,
    Downloading,
    Paused,
    Flashing,
    Verifying,
    Ejecting,
    Complete,
    Failed,
}

/// Structured JSON-lines progress event emitted by `crown-flasher` on stdout.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FlashProgressEvent {
    pub phase: FlashPhase,
    pub bytes_processed: u64,
    pub total_bytes: u64,
    pub speed_mbps: f64,
    pub message: Option<String>,
}
