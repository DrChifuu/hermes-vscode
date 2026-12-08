use crate::safety::is_hard_excluded;
use ignore::WalkBuilder;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub path: String,
    pub size: u64,
    pub mtime_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanManifest {
    pub root: String,
    pub total_files: usize,
    pub total_bytes: u64,
    pub skipped_sensitive: usize,
    pub files: Vec<ScannedFile>,
}

pub fn scan_workspace(root: &Path, include_hash: bool) -> io::Result<ScanManifest> {
    let canonical = root.canonicalize()?;
    let mut files = Vec::new();
    let mut total_bytes = 0u64;
    let mut skipped_sensitive = 0usize;

    let walker = WalkBuilder::new(&canonical)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .build();

    for entry in walker.flatten() {
        let path = entry.path();
        if path == canonical {
            continue;
        }
        let Ok(rel) = path.strip_prefix(&canonical) else {
            continue;
        };
        if is_hard_excluded(rel) {
            if entry.file_type().is_some_and(|ft| ft.is_file()) {
                skipped_sensitive += 1;
            }
            continue;
        }
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let size = meta.len();
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64);

        let sha256 = if include_hash && size <= 10 * 1024 * 1024 {
            hash_file(path).ok()
        } else {
            None
        };

        total_bytes += size;
        files.push(ScannedFile {
            path: rel.to_string_lossy().replace('\\', "/"),
            size,
            mtime_ms,
            sha256,
        });
    }

    files.sort_by(|a, b| a.path.cmp(&b.path));

    Ok(ScanManifest {
        root: canonical.to_string_lossy().to_string(),
        total_files: files.len(),
        total_bytes,
        skipped_sensitive,
        files,
    })
}

fn hash_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 16384];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn scans_files_and_skips_secrets() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("hermes-sync-test-{unique}"));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/app.ts"), "export const x = 1;\n").unwrap();
        fs::write(dir.join(".env"), "SECRET=123\n").unwrap();
        fs::write(dir.join("auth.json"), "{}\n").unwrap();

        let manifest = scan_workspace(&dir, true).unwrap();
        assert_eq!(manifest.total_files, 1);
        assert_eq!(manifest.files[0].path, "src/app.ts");
        assert!(manifest.files[0].sha256.is_some());
        assert_eq!(manifest.skipped_sensitive, 2);

        let _ = fs::remove_dir_all(&dir);
    }
}
