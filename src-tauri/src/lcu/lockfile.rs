//! The client's lockfile: `LeagueClient:<pid>:<port>:<password>:<protocol>`. Twin of `src/main/lcu/lockfile.ts`.

use std::path::{Path, PathBuf};

use crate::http::Scheme;

/// No `Debug`: the password must not end up in a log line.
#[derive(Clone, PartialEq)]
pub struct LcuCredentials {
    pub port: u16,
    pub password: String,
    pub scheme: Scheme,
}

pub fn parse_lockfile(text: &str) -> Option<LcuCredentials> {
    let parts: Vec<&str> = text.trim().split(':').collect();
    let [_, pid, port, password, protocol, ..] = parts[..] else { return None };
    pid.parse::<u32>().ok()?;
    let port = port.parse::<u16>().ok().filter(|&p| p > 0)?;
    let scheme = match protocol {
        "https" => Scheme::Https,
        "http" => Scheme::Http,
        _ => return None,
    };
    if password.is_empty() {
        return None;
    }
    Some(LcuCredentials { port, password: password.to_owned(), scheme })
}

/// Where the lockfile can be. The `LOL_APM_LOCKFILE` environment variable comes before everything else.
pub fn lockfile_candidates(os: &str, env: impl Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    let env = |k: &str| env(k).filter(|v| !v.is_empty());
    let mut out: Vec<PathBuf> = env("LOL_APM_LOCKFILE").map(PathBuf::from).into_iter().collect();
    match os {
        "macos" => {
            let app = "Applications/League of Legends.app/Contents/LoL/lockfile";
            out.push(Path::new("/").join(app));
            out.extend(env("HOME").map(|home| Path::new(&home).join(app)));
        }
        "windows" => {
            out.push(PathBuf::from(r"C:\Riot Games\League of Legends\lockfile"));
            out.extend(env("LOCALAPPDATA").map(|dir| PathBuf::from(format!(r"{dir}\Riot Games\League of Legends\lockfile"))));
        }
        _ => {}
    }
    out
}

/// The first readable and valid lockfile; `None` while the client is closed.
pub fn read_lockfile(paths: &[PathBuf], read: impl Fn(&Path) -> std::io::Result<String>) -> Option<LcuCredentials> {
    paths.iter().find_map(|p| parse_lockfile(&read(p).ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_valid_lockfile_line() {
        let c = parse_lockfile("LeagueClient:4242:51234:abcDEF123:https\n").unwrap();
        assert!(c.port == 51234 && c.password == "abcDEF123" && c.scheme == Scheme::Https);
    }

    #[test]
    fn missing_field_bad_port_or_protocol_gives_none() {
        for bad in ["", "LeagueClient:1:2", "LeagueClient:1:99999:pw:https", "LeagueClient:1:0:pw:https", "LeagueClient:1:5000::https", "LeagueClient:1:5000:pw:ftp"] {
            assert!(parse_lockfile(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn candidates_environment_first_then_the_install_path() {
        let env = |k: &str| match k {
            "HOME" => Some("/Users/x".to_owned()),
            "LOL_APM_LOCKFILE" => Some("/tmp/lf".to_owned()),
            _ => None,
        };
        let c = lockfile_candidates("macos", env);
        assert_eq!(c[0], Path::new("/tmp/lf"));
        assert_eq!(c[1], Path::new("/Applications/League of Legends.app/Contents/LoL/lockfile"));
        assert_eq!(c[2], Path::new("/Users/x/Applications/League of Legends.app/Contents/LoL/lockfile"));
        assert_eq!(lockfile_candidates("windows", |_| None)[0], Path::new(r"C:\Riot Games\League of Legends\lockfile"));
    }

    #[test]
    fn read_lockfile_takes_the_first_valid_file_or_none() {
        let read = |p: &Path| match p.to_str() {
            Some("/b") => Ok("broken".to_owned()),
            Some("/c") => Ok("LeagueClient:1:5000:pw:https".to_owned()),
            _ => Err(std::io::ErrorKind::NotFound.into()),
        };
        let paths = ["/a", "/b", "/c"].map(PathBuf::from);
        assert!(read_lockfile(&paths, read).is_some_and(|c| c.port == 5000));
        assert!(read_lockfile(&paths[..2], read).is_none());
    }
}
