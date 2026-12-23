//! "Start with the League client": opens the app in the tray when the client starts (setting `openWithClient`).
//!
//! macOS: nothing of ours runs while waiting. launchd watches the client's lockfile and starts this program with
//! `FLAG` when the file changes; it looks once, opens the app if needed, and ends.
//!
//! Windows has no such watcher for normal users. There this program waits in the background, started with `FLAG`
//! at login and when the setting is turned on. It never creates a window or a web view, so it stays small.
//!
//! Either way the program returns from `run` before any part of Tauri starts.

use std::path::Path;

use crate::log::log;

pub const FLAG: &str = "--client-watch";

/// The launcher itself. Not RiotClientServices, which also runs for other games and in the background.
const CLIENT: &str = "LeagueClient";

/// What one look at the running programs found.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
struct Running {
    client: bool,
    app: bool,
}

impl Running {
    /// `program`: a full path on macOS, a file name on Windows. `own`: this program, in the same form.
    fn add(&mut self, program: &str, own: &str) {
        self.client |= is_client(program);
        self.app |= if cfg!(windows) { program.eq_ignore_ascii_case(own) } else { program == own };
    }
}

fn is_client(program: &str) -> bool {
    let file = program.rsplit('/').next().unwrap_or(program);
    let name = match file.len().checked_sub(4) {
        Some(at) if file.is_char_boundary(at) && file[at..].eq_ignore_ascii_case(".exe") => &file[..at],
        _ => file,
    };
    name.eq_ignore_ascii_case(CLIENT)
}

/// Runs instead of the app when started with `FLAG`.
pub fn run() {
    crate::log::init(crate::paths::log_path(&crate::paths::data_dir()));
    match std::env::current_exe().and_then(|exe| exe.canonicalize()) {
        Ok(exe) => system::run(&exe),
        Err(e) => log(format!("client watch: own path unknown: {e}")),
    }
}

/// Turns the setting on or off in the system. Starts other programs and waits for them: call it off the main
/// thread. `identifier` keeps test builds apart from the released app.
pub fn apply(enabled: bool, identifier: &str) {
    if !crate::startup::is_packaged() {
        return;
    }
    let name = format!("{identifier}.client-watch");
    match system::apply(enabled, &name) {
        Ok(()) => log(format!("client watch: enabled={enabled}")),
        Err(e) => log(format!("client watch: could not set enabled={enabled}: {e}")),
    }
}

/// Opens the app unless it runs already.
fn open_app(exe: &Path, running: Running) {
    if running.app {
        return;
    }
    log("client watch: the League client started, opening the app");
    if let Err(e) = system::open(exe) {
        log(format!("client watch: could not open the app: {e}"));
    }
}

#[cfg(target_os = "macos")]
mod system {
    use std::ffi::c_void;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::Duration;

    use super::{open_app, Running, FLAG};
    use crate::lcu::lockfile::lockfile_candidates;

    const LAUNCHCTL: &str = "/bin/launchctl";

    pub fn run(exe: &Path) {
        // The file also changes when the client quits. Then it is gone, and the app must not come back.
        if !lockfiles().iter().any(|f| f.exists()) {
            return;
        }
        let running = look(exe);
        if running.client {
            open_app(exe, running);
        }
    }

    pub fn open(exe: &Path) -> Result<(), String> {
        let bundle = exe.ancestors().nth(3).ok_or("not in an app bundle")?;
        // -g: the client keeps the focus. Through `open` the app is its own process for the Accessibility permission.
        let mut open = Command::new("/usr/bin/open");
        run_quietly(open.arg("-g").arg(bundle).args(["--args", crate::startup::HIDDEN_FLAG]))
    }

    pub fn apply(enabled: bool, label: &str) -> Result<(), String> {
        let home = dirs::home_dir().ok_or("no home folder")?;
        let dir = home.join("Library/LaunchAgents");
        let file = dir.join(format!("{label}.plist"));
        let domain = format!("gui/{}", unsafe { getuid() });
        let service = format!("{domain}/{label}");
        let loaded = run_quietly(Command::new(LAUNCHCTL).args(["print", &service])).is_ok();

        if !enabled {
            match std::fs::remove_file(&file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
                _ => {}
            }
            return if loaded { run_quietly(Command::new(LAUNCHCTL).args(["bootout", &service])) } else { Ok(()) };
        }

        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let wanted = agent_plist(label, &exe, &watched(lockfiles()));
        if loaded && std::fs::read_to_string(&file).is_ok_and(|now| now == wanted) {
            return Ok(());
        }
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(&file, wanted).map_err(|e| e.to_string())?;
        if loaded {
            run_quietly(Command::new(LAUNCHCTL).args(["bootout", &service]))?;
        }
        // Right after a bootout launchd can still be busy with the old one
        let mut result = Ok(());
        for _ in 0..5 {
            result = run_quietly(Command::new(LAUNCHCTL).arg("bootstrap").arg(&domain).arg(&file));
            if result.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
        result
    }

    fn lockfiles() -> Vec<PathBuf> {
        lockfile_candidates("macos", |k| std::env::var(k).ok())
    }

    /// Only where the client is installed: for a path whose folder is missing, launchd would watch a folder above
    /// it, such as the home folder. Without any, the usual place, for a client that is installed later.
    fn watched(mut files: Vec<PathBuf>) -> Vec<PathBuf> {
        let usual = files.first().cloned();
        files.retain(|f| f.parent().is_some_and(Path::is_dir));
        if files.is_empty() {
            files.extend(usual);
        }
        files
    }

    pub(super) fn agent_plist(label: &str, exe: &Path, files: &[PathBuf]) -> String {
        let text = |s: &str| format!("<string>{}</string>", s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;"));
        let files: String = files.iter().map(|f| text(&f.to_string_lossy())).collect();
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>{}
  <key>ProgramArguments</key><array>{}{}</array>
  <key>WatchPaths</key><array>{files}</array>
</dict>
</plist>
"#,
            text(label),
            text(&exe.to_string_lossy()),
            text(FLAG),
        )
    }

    /// Waits for the program. An error holds what it wrote to stderr.
    fn run_quietly(command: &mut Command) -> Result<(), String> {
        let out = command.stdin(Stdio::null()).stdout(Stdio::null()).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            return Ok(());
        }
        Err(format!("{}: {}", out.status, String::from_utf8_lossy(&out.stderr).trim()))
    }

    extern "C" {
        fn getuid() -> u32;
        fn proc_listallpids(buffer: *mut c_void, size: i32) -> i32;
        fn proc_pidpath(pid: i32, buffer: *mut c_void, size: u32) -> i32;
    }

    pub(super) fn look(exe: &Path) -> Running {
        let own = exe.to_string_lossy();
        let mut pids = vec![0i32; 16_384];
        let count = unsafe { proc_listallpids(pids.as_mut_ptr().cast(), std::mem::size_of_val(&pids[..]) as i32) };
        pids.truncate(count.max(0) as usize);

        let mut running = Running::default();
        let mut path = [0u8; 4096]; // PROC_PIDPATHINFO_MAXSIZE
        for pid in pids {
            if pid as u32 == std::process::id() {
                continue;
            }
            let len = unsafe { proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
            if len > 0 {
                running.add(&String::from_utf8_lossy(&path[..len as usize]), &own);
            }
        }
        running
    }
}

#[cfg(windows)]
mod system {
    use std::ffi::{c_char, c_void, CStr, CString};
    use std::path::Path;
    use std::process::Command;

    use super::{open_app, Running, FLAG};
    use crate::log::log;

    const POLL_MS: u32 = 5000;

    extern "C" {
        /// Calls `visit` with the file name of every running program but this one. 0 when the list cannot be read.
        fn juke_each_process(visit: extern "C" fn(*mut c_void, *const c_char), context: *mut c_void) -> i32;
        /// 1: this is the only watcher with this name. 0: there is one already, or the system refused.
        fn juke_watch_begin(name: *const c_char) -> i32;
        /// Waits. 1: go on. 0: asked to stop.
        fn juke_watch_wait(milliseconds: u32) -> i32;
        /// Asks a running watcher to stop.
        fn juke_watch_stop(name: *const c_char);
        /// 0: done. -1: failed, `error` is filled in (NUL-terminated).
        fn juke_watch_at_login(enabled: i32, name: *const c_char, error: *mut u8, error_len: usize) -> i32;
    }

    /// Tells a start of the client from one that is still running.
    #[derive(Default)]
    pub(super) struct Starts {
        seen: bool,
        missing: u32,
    }

    impl Starts {
        /// Looks without the client before the next start counts. It restarts itself, for example after an update.
        const GONE_AFTER: u32 = 3;

        pub fn observe(&mut self, client: bool) -> bool {
            if client {
                self.missing = 0;
                return !std::mem::replace(&mut self.seen, true);
            }
            self.missing = self.missing.saturating_add(1);
            if self.missing >= Self::GONE_AFTER {
                self.seen = false;
            }
            false
        }
    }

    pub fn run(exe: &Path) {
        // Started by `apply` or by the Run key, both with the name behind the flag
        let Some(name) = std::env::args().skip_while(|a| a != FLAG).nth(1).and_then(|n| CString::new(n).ok()) else {
            return log("client watch: started without a name");
        };
        if unsafe { juke_watch_begin(name.as_ptr()) } == 0 {
            return;
        }
        let mut starts = Starts::default();
        loop {
            if let Some(running) = look(exe) {
                if starts.observe(running.client) {
                    open_app(exe, running);
                }
            }
            if unsafe { juke_watch_wait(POLL_MS) } == 0 {
                return;
            }
        }
    }

    pub fn open(exe: &Path) -> Result<(), String> {
        Command::new(exe).arg(crate::startup::HIDDEN_FLAG).spawn().map(drop).map_err(|e| e.to_string())
    }

    pub fn apply(enabled: bool, name: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let mut error = [0u8; 256];
        if unsafe { juke_watch_at_login(i32::from(enabled), c_name.as_ptr(), error.as_mut_ptr(), error.len()) } != 0 {
            return Err(crate::focus::c_text(&error));
        }
        if !enabled {
            unsafe { juke_watch_stop(c_name.as_ptr()) };
            return Ok(());
        }
        // Ends by itself when one is running
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        Command::new(exe).args([FLAG, name]).spawn().map(drop).map_err(|e| e.to_string())
    }

    pub(super) fn look(exe: &Path) -> Option<Running> {
        struct Look {
            own: String,
            running: Running,
        }
        extern "C" fn visit(context: *mut c_void, name: *const c_char) {
            let look = unsafe { &mut *context.cast::<Look>() };
            look.running.add(&unsafe { CStr::from_ptr(name) }.to_string_lossy(), &look.own);
        }
        let own = exe.file_name()?.to_string_lossy().into_owned();
        let mut look = Look { own, running: Running::default() };
        let read = unsafe { juke_each_process(visit, (&raw mut look).cast()) };
        (read != 0).then_some(look.running)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_league_client_counts() {
        for client in ["/Applications/League of Legends.app/Contents/LoL/LeagueClient.app/Contents/MacOS/LeagueClient", "LeagueClient.exe", "leagueclient.EXE"] {
            assert!(is_client(client), "{client}");
        }
        for other in ["RiotClientServices.exe", "LeagueClientUx.exe", "/x/LeagueClient.app/Contents/MacOS/Helper", "é.exe", ".exe", ""] {
            assert!(!is_client(other), "{other}");
        }
    }

    #[test]
    fn finds_the_client_and_the_app_among_the_programs() {
        let mut running = Running::default();
        running.add("explorer.exe", "juke-apm.exe");
        assert_eq!(running, Running { client: false, app: false });
        running.add("LeagueClient.exe", "juke-apm.exe");
        assert_eq!(running, Running { client: true, app: false });
        running.add("juke-apm.exe", "juke-apm.exe");
        assert_eq!(running, Running { client: true, app: true });
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_the_running_programs() {
        // PID 1 always runs, and the paths of other users' programs can be read too
        assert!(system::look(Path::new("/sbin/launchd")).app);
        assert!(!system::look(Path::new("/nowhere/juke-apm")).app);
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_running_programs() {
        assert!(system::look(Path::new("svchost.exe")).unwrap().app);
        assert!(!system::look(Path::new("juke-nowhere.exe")).unwrap().app);
    }

    #[cfg(windows)]
    #[test]
    fn a_start_counts_once_until_the_client_was_gone_for_a_while() {
        let mut starts = system::Starts::default();
        let seen: Vec<bool> = [true, true, false, true, false, false, false, true].map(|c| starts.observe(c)).to_vec();
        assert_eq!(seen, [true, false, false, false, false, false, false, true]);
    }

    /// Writes to ~/Library/LaunchAgents and launchd: `cargo test -- --ignored`.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn turns_the_agent_on_and_off() {
        let label = "dev.aliemrevezir.juke-apm.unit-test.client-watch";
        let file = dirs::home_dir().unwrap().join(format!("Library/LaunchAgents/{label}.plist"));
        for _ in 0..2 {
            system::apply(true, label).unwrap();
            assert!(file.exists());
        }
        // A changed file is loaded again
        std::fs::write(&file, "").unwrap();
        system::apply(true, label).unwrap();
        for _ in 0..2 {
            system::apply(false, label).unwrap();
            assert!(!file.exists());
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_agent_file_is_valid_and_escapes_paths() {
        let files = ["/A & B/lockfile".into()];
        let text = system::agent_plist("a.b", Path::new("/Apps/Juke <1>.app/Contents/MacOS/juke-apm"), &files);
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("a.plist");
        std::fs::write(&file, text).unwrap();
        let out = std::process::Command::new("/usr/bin/plutil").args(["-convert", "json", "-o", "-"]).arg(&file).output().unwrap();
        let agent: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(agent["ProgramArguments"], serde_json::json!(["/Apps/Juke <1>.app/Contents/MacOS/juke-apm", FLAG]));
        assert_eq!(agent["WatchPaths"], serde_json::json!(["/A & B/lockfile"]));
    }
}
