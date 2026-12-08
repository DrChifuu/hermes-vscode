use std::path::Path;

/// Immutable exclusion list: secrets, keys, VCS metadata, and heavy build outputs.
/// These patterns are ALWAYS excluded from rsync/sync operations regardless of user settings.
pub const HARD_EXCLUDES: &[&str] = &[
    ".git/",
    "node_modules/",
    "target/",
    ".venv/",
    "__pycache__/",
    "dist/",
    ".env",
    ".env.*",
    "auth.json",
    "*.pem",
    "*.key",
    "*.jks",
    "*.keystore",
    "*.p12",
    "id_rsa*",
    "id_ed25519*",
    "secrets.yaml",
    "secrets.json",
];

/// Returns true if a relative path matches any immutable sensitive/build exclusion.
pub fn is_hard_excluded(rel_path: &Path) -> bool {
    for component in rel_path.components() {
        let name = component.as_os_str().to_string_lossy();
        if matches_excluded_name(&name) {
            return true;
        }
    }
    false
}

fn matches_excluded_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        ".git"
            | "node_modules"
            | "target"
            | ".venv"
            | "__pycache__"
            | "dist"
            | ".env"
            | "auth.json"
            | "secrets.yaml"
            | "secrets.json"
    ) {
        return true;
    }
    if lower.starts_with(".env.") || lower.starts_with("id_rsa") || lower.starts_with("id_ed25519")
    {
        return true;
    }
    if lower.ends_with(".pem")
        || lower.ends_with(".key")
        || lower.ends_with(".jks")
        || lower.ends_with(".keystore")
        || lower.ends_with(".p12")
    {
        return true;
    }
    false
}

/// Strict SSH host validation to prevent option injection (e.g. `-oProxyCommand=...`).
pub fn validate_ssh_host(host: &str) -> Result<(), String> {
    let trimmed = host.trim();
    if trimmed.is_empty() {
        return Err("SSH host cannot be empty".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("SSH host cannot start with '-'".to_string());
    }
    if trimmed.len() > 253 {
        return Err("SSH host exceeds maximum length".to_string());
    }
    for ch in trimmed.chars() {
        if !(ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_' | '@' | ':')) {
            return Err(format!("SSH host contains forbidden character: '{ch}'"));
        }
    }
    Ok(())
}

/// Strict remote path validation to prevent path traversal or shell metacharacter injection.
pub fn validate_remote_path(path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Remote path cannot be empty".to_string());
    }
    if !trimmed.starts_with('/') && !trimmed.starts_with("~/") {
        return Err("Remote path must be absolute ('/') or home-relative ('~/')".to_string());
    }
    if trimmed.contains("..") {
        return Err("Remote path cannot contain '..'".to_string());
    }
    for ch in trimmed.chars() {
        if ch.is_control()
            || matches!(
                ch,
                ';' | '&' | '|' | '$' | '`' | '>' | '<' | '(' | ')' | '{' | '}' | '"' | '\'' | '\\'
            )
        {
            return Err(format!("Remote path contains forbidden character: '{ch}'"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn excludes_secrets_and_build_dirs() {
        assert!(is_hard_excluded(&PathBuf::from(".env")));
        assert!(is_hard_excluded(&PathBuf::from("backend/.env.production")));
        assert!(is_hard_excluded(&PathBuf::from("config/auth.json")));
        assert!(is_hard_excluded(&PathBuf::from("certs/server.pem")));
        assert!(is_hard_excluded(&PathBuf::from("android/release.jks")));
        assert!(is_hard_excluded(&PathBuf::from("keys/id_ed25519")));
        assert!(is_hard_excluded(&PathBuf::from(
            "node_modules/pkg/index.js"
        )));
        assert!(is_hard_excluded(&PathBuf::from("crates/target/debug/bin")));
        assert!(!is_hard_excluded(&PathBuf::from("src/extension.ts")));
        assert!(!is_hard_excluded(&PathBuf::from("crates/src/main.rs")));
    }

    #[test]
    fn rejects_ssh_option_injection() {
        assert!(validate_ssh_host("-oProxyCommand=id").is_err());
        assert!(validate_ssh_host("orangepi; rm -rf /").is_err());
        assert!(validate_ssh_host("").is_err());
        assert!(validate_ssh_host("orangepi").is_ok());
        assert!(validate_ssh_host("root@192.168.2.100").is_ok());
    }

    #[test]
    fn validates_remote_paths() {
        assert!(validate_remote_path("/opt/hermes-agent-teams").is_ok());
        assert!(validate_remote_path("~/projects/nube").is_ok());
        assert!(validate_remote_path("../etc/passwd").is_err());
        assert!(validate_remote_path("/opt/app;whoami").is_err());
        assert!(validate_remote_path("relative/path").is_err());
    }
}
