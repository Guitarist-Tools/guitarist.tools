//! RAII cleanup guard for temporary staging files created during atomic writes.

use std::fs;
use std::path::{Path, PathBuf};

/// Removes a temporary staging file on [`Drop`] unless [`TempFileGuard::defuse`]
/// is called after the file is committed (for example via [`fs::rename`]).
pub struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    /// Creates an armed guard for `path`.
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            armed: true,
        }
    }

    /// Returns the guarded staging file path.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Disarms the guard once the staging file has been committed.
    pub fn defuse(mut self) {
        self.armed = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::TempFileGuard;
    use std::fs;

    #[test]
    fn drop_removes_staging_file_when_armed_and_preserves_when_defused() {
        let dir = std::env::temp_dir().join(format!("gt-temp-guard-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");

        let armed_path = dir.join("armed.part");
        fs::write(&armed_path, b"staging").expect("write armed");
        {
            let guard = TempFileGuard::new(&armed_path);
            assert_eq!(guard.path(), armed_path.as_path());
        }
        assert!(!armed_path.exists());

        let defused_path = dir.join("defused.part");
        fs::write(&defused_path, b"committed").expect("write defused");
        {
            let guard = TempFileGuard::new(&defused_path);
            guard.defuse();
        }
        assert!(defused_path.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
