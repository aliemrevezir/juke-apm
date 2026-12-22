//! "LoL APM" became "Juke APM": copies the old data folder (`lol-apm-cpc`) into the new one, once. Twin of
//! `src/main/migrate.ts`. Never overwrites a file, never touches the old folder, and never stops the start.

use std::path::Path;

pub const LEGACY_DIR_NAME: &str = "lol-apm-cpc";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MigrateResult {
    Migrated,
    Skipped,
    Failed,
}

/// Does the folder hold user data (settings or matches)?
fn has_data(dir: &Path) -> bool {
    dir.join("settings.json").exists() || dir.join("matches/index.json").exists()
}

pub fn migrate_legacy_data(data: &Path, legacy: &Path) -> MigrateResult {
    if !has_data(legacy) || has_data(data) {
        return MigrateResult::Skipped;
    }
    match copy_dir(legacy, data) {
        Ok(()) => MigrateResult::Migrated,
        Err(_) => MigrateResult::Failed,
    }
}

/// Plain files and folders only: Chromium leaves links to its running process (`SingletonLock`) in the folder.
fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let (kind, target) = (entry.file_type()?, to.join(entry.file_name()));
        if kind.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() && !target.exists() {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    // ── same cases as src/main/migrate.test.ts ──

    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let (legacy, target) = (tmp.path().join(LEGACY_DIR_NAME), tmp.path().join("juke-apm"));
        (tmp, legacy, target)
    }

    fn seed_legacy(legacy: &Path) {
        fs::create_dir_all(legacy.join("matches")).unwrap();
        fs::write(legacy.join("matches/index.json"), r#"[{"id":"m1"}]"#).unwrap();
        fs::write(legacy.join("matches/m1.json"), r#"{"id":"m1"}"#).unwrap();
        fs::write(legacy.join("settings.json"), r#"{"old":true}"#).unwrap();
    }

    #[test]
    fn copies_the_old_data_into_an_empty_target_and_leaves_the_source() {
        let (_tmp, legacy, target) = setup();
        seed_legacy(&legacy);
        #[cfg(unix)]
        std::os::unix::fs::symlink("host-1234", legacy.join("SingletonLock")).unwrap();
        assert_eq!(migrate_legacy_data(&target, &legacy), MigrateResult::Migrated);
        assert_eq!(fs::read_to_string(target.join("matches/m1.json")).unwrap(), r#"{"id":"m1"}"#);
        assert_eq!(fs::read_to_string(target.join("settings.json")).unwrap(), r#"{"old":true}"#);
        assert!(legacy.join("settings.json").exists());
        assert!(target.join("SingletonLock").symlink_metadata().is_err());
    }

    #[test]
    fn a_target_with_data_is_left_alone() {
        let (_tmp, legacy, target) = setup();
        seed_legacy(&legacy);
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("settings.json"), r#"{"new":true}"#).unwrap();
        assert_eq!(migrate_legacy_data(&target, &legacy), MigrateResult::Skipped);
        assert_eq!(fs::read_to_string(target.join("settings.json")).unwrap(), r#"{"new":true}"#);
        assert!(!target.join("matches").exists());
    }

    #[test]
    fn a_target_with_only_a_log_still_gets_the_data() {
        let (_tmp, legacy, target) = setup();
        seed_legacy(&legacy);
        fs::write(legacy.join("juke-apm.log"), "old").unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("juke-apm.log"), "x").unwrap();
        assert_eq!(migrate_legacy_data(&target, &legacy), MigrateResult::Migrated);
        assert!(target.join("matches/index.json").exists());
        assert_eq!(fs::read_to_string(target.join("juke-apm.log")).unwrap(), "x", "not overwritten");
    }

    #[test]
    fn without_a_source_nothing_happens() {
        let (_tmp, legacy, target) = setup();
        assert_eq!(migrate_legacy_data(&target, &legacy), MigrateResult::Skipped);
        assert!(!target.exists());
    }

    #[test]
    fn a_copy_that_fails_reports_it() {
        let (_tmp, legacy, target) = setup();
        seed_legacy(&legacy);
        // The target path is a file: no folder can be made there
        fs::write(&target, "a file").unwrap();
        assert_eq!(migrate_legacy_data(&target, &legacy), MigrateResult::Failed);
    }
}
