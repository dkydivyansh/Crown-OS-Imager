use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Top-level manifest describing available Crown OS images.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OsCatalog {
    pub schema_version: u32,
    pub updated_at: String,
    pub images: Vec<OsImageEntry>,
}

/// Metadata for a single downloadable Crown OS release image.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OsImageEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub edition: String,
    pub arch: String,
    pub description: String,
    pub url: String,
    pub sha256: String,
    pub compressed_size_bytes: u64,
    pub extracted_size_bytes: u64,
    pub release_date: String,
    #[serde(default)]
    pub recommended: bool,
}

#[derive(Debug, Error)]
pub enum CatalogError {
    #[error("failed to parse catalog JSON: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("unsupported catalog schema version {0}")]
    UnsupportedSchema(u32),
}

impl OsCatalog {
    /// Parses and validates a Crown OS catalog JSON payload.
    pub fn from_json_str(raw: &str) -> Result<Self, CatalogError> {
        let catalog: Self = serde_json::from_str(raw)?;
        if catalog.schema_version != 1 {
            return Err(CatalogError::UnsupportedSchema(catalog.schema_version));
        }
        Ok(catalog)
    }
}

/// Returns a built-in fallback catalog for offline development and initial UI preview.
pub fn bundled_catalog() -> OsCatalog {
    OsCatalog {
        schema_version: 1,
        updated_at: "2026-12-05T00:00:00Z".to_string(),
        images: vec![
            OsImageEntry {
                id: "crown-os-desktop-x86_64".to_string(),
                name: "Crown OS Desktop".to_string(),
                version: "26.12".to_string(),
                edition: "Desktop".to_string(),
                arch: "x86_64".to_string(),
                description: "Full Crown OS workstation experience with desktop environment and core utilities.".to_string(),
                url: "https://releases.crownos.org/26.12/crown-os-26.12-desktop-amd64.iso".to_string(),
                sha256: "0000000000000000000000000000000000000000000000000000000000000000".to_string(),
                compressed_size_bytes: 2_400_000_000,
                extracted_size_bytes: 2_400_000_000,
                release_date: "2026-12-01".to_string(),
                recommended: true,
            },
            OsImageEntry {
                id: "crown-os-minimal-x86_64".to_string(),
                name: "Crown OS Minimal".to_string(),
                version: "26.12".to_string(),
                edition: "Server / Minimal".to_string(),
                arch: "x86_64".to_string(),
                description: "Lightweight headless Crown OS base image for servers and custom builds.".to_string(),
                url: "https://releases.crownos.org/26.12/crown-os-26.12-minimal-amd64.iso".to_string(),
                sha256: "0000000000000000000000000000000000000000000000000000000000000000".to_string(),
                compressed_size_bytes: 850_000_000,
                extracted_size_bytes: 850_000_000,
                release_date: "2026-12-01".to_string(),
                recommended: false,
            },
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_bundled_catalog() {
        let catalog = bundled_catalog();
        let json = serde_json::to_string(&catalog).expect("serialize");
        let parsed = OsCatalog::from_json_str(&json).expect("parse");
        assert_eq!(parsed, catalog);
    }

    #[test]
    fn rejects_unknown_schema_version() {
        let raw = r#"{"schemaVersion":99,"updatedAt":"2026-12-05","images":[]}"#;
        let err = OsCatalog::from_json_str(raw).unwrap_err();
        assert!(matches!(err, CatalogError::UnsupportedSchema(99)));
    }
}
