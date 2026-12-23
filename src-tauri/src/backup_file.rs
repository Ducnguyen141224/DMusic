//! Desktop backup writes. Never truncate the selected destination, nor remove it to retry a rename.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::Path,
};

pub(crate) fn save(path: &Path, nonce: &str, document: &[u8]) -> io::Result<()> {
    replace_with(path, nonce, |file| file.write_all(document))
}

fn replace_with(path: &Path, nonce: &str, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    // Do not replace a directory, symlink, or explicitly read-only existing backup.
    match fs::symlink_metadata(path) {
        Ok(m) if !m.file_type().is_file() || m.permissions().readonly() => {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, "not a writable regular file"));
        }
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }

    // Open before writing; on Unix the directory entry itself must also be flushed after rename.
    #[cfg(unix)]
    let directory = File::open(parent)?;

    let temp = parent.join(format!(".dmusic-backup-{nonce}.tmp"));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
    let mut file = options.open(&temp)?;
    let result = (|| {
        write(&mut file)?;
        file.sync_all()?;
        drop(file); // Windows: do not hold our own open handle across replacement.
        // Same-directory rename is the commit point. No delete/copy fallback on error.
        fs::rename(&temp, path)
    })();
    // On a failed write/sync/rename, only our uniquely created sibling is disposable.
    if let Err(e) = result {
        let _ = fs::remove_file(temp);
        return Err(e);
    }
    // A post-rename sync error means the complete file exists but durability is unconfirmed.
    // Windows has no std directory fsync; file contents were flushed before the rename.
    #[cfg(unix)]
    directory.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{path::PathBuf, sync::atomic::{AtomicU64, Ordering}};

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            static ID: AtomicU64 = AtomicU64::new(0);
            let p = std::env::temp_dir().join(format!("dmusic-atomic-{}-{}", std::process::id(), ID.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Dir { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }

    #[test]
    fn writes_new_and_replaces_existing_entirely() {
        let dir = Dir::new();
        let path = dir.0.join("backup.json");
        save(&path, "first", b"stale-long-document").unwrap();
        save(&path, "second", b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn partial_write_error_preserves_previous_backup_and_cleans_stage() {
        let dir = Dir::new();
        let path = dir.0.join("backup.json");
        fs::write(&path, b"last valid backup").unwrap();
        let err = replace_with(&path, "partial", |file| {
            file.write_all(b"partial")?;
            assert_eq!(fs::read(&path)?, b"last valid backup");
            Err(io::Error::other("simulated write failure"))
        }).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::Other);
        assert_eq!(fs::read(&path).unwrap(), b"last valid backup");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn refuses_staging_collision_and_leaves_both_files_untouched() {
        let dir = Dir::new();
        let path = dir.0.join("backup.json");
        let stage = dir.0.join(".dmusic-backup-used.tmp");
        fs::write(&path, b"keep").unwrap();
        fs::write(&stage, b"other").unwrap();
        assert_eq!(save(&path, "used", b"new").unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(path).unwrap(), b"keep");
        assert_eq!(fs::read(stage).unwrap(), b"other");
    }

    #[test]
    fn rename_failure_never_removes_the_newly_occupied_destination() {
        let dir = Dir::new();
        let path = dir.0.join("backup.json");
        let result = replace_with(&path, "race", |file| {
            file.write_all(b"new")?;
            fs::create_dir(&path)?;
            fs::write(path.join("keep"), b"old")
        });
        assert!(result.is_err());
        assert_eq!(fs::read(path.join("keep")).unwrap(), b"old");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }
}
