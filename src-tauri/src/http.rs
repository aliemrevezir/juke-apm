//! Read-only GET requests to the game (Live Client Data API) and to its client (LCU), both on this computer.
//!
//! Riot's local certificates are self-signed, so certificate checks are off for this agent. That is only
//! acceptable because the host is fixed: callers pass a port and a path, and every URL starts with 127.0.0.1.

use std::sync::OnceLock;
use std::time::Duration;

use serde_json::Value;
use ureq::tls::{TlsConfig, TlsProvider};
use ureq::Agent;

/// Largest answer read. A full `allgamedata` is around 50 kB, a match history page a few hundred.
const MAX_BODY: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scheme {
    Http,
    Https,
}

fn agent() -> &'static Agent {
    static AGENT: OnceLock<Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        Agent::config_builder()
            .tls_config(TlsConfig::builder().provider(TlsProvider::Rustls).disable_verification(true).build())
            .http_status_as_error(false)
            .max_redirects(0)
            // Never send local requests (one of them carries the client's password) through a system proxy
            .proxy(None)
            .build()
            .into()
    })
}

/// Status code and body. `Err` only when no complete answer arrived.
pub fn get_local(scheme: Scheme, port: u16, path: &str, authorization: Option<&str>, timeout: Duration) -> Result<(u16, Vec<u8>), String> {
    let scheme = match scheme {
        Scheme::Http => "http",
        Scheme::Https => "https",
    };
    // Same limits as the Electron build: `timeout` to connect, twice that for the whole request
    let mut req = agent()
        .get(format!("{scheme}://127.0.0.1:{port}{path}"))
        .header("Accept", "application/json")
        .config()
        .timeout_connect(Some(timeout))
        .timeout_global(Some(timeout * 2))
        .build();
    if let Some(auth) = authorization {
        req = req.header("Authorization", auth);
    }
    let mut res = req.call().map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let body = res.body_mut().with_config().limit(MAX_BODY).read_to_vec().map_err(|e| e.to_string())?;
    Ok((status, body))
}

/// `fetchAllGameData`: the whole match snapshot, or why there is none.
pub fn fetch_all_game_data() -> Result<Value, String> {
    let (status, body) = get_local(Scheme::Https, 2999, "/liveclientdata/allgamedata", None, Duration::from_millis(1500))?;
    if status != 200 {
        return Err(format!("HTTP {status}"));
    }
    serde_json::from_slice(&body).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn serve_once(response: &'static str) -> (u16, std::thread::JoinHandle<String>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap();
            s.write_all(response.as_bytes()).unwrap();
            String::from_utf8_lossy(&buf[..n]).into_owned()
        });
        (port, handle)
    }

    #[test]
    fn returns_status_and_body_and_sends_the_authorization() {
        let (port, server) = serve_once("HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        let res = get_local(Scheme::Http, port, "/x?a=1", Some("Basic abc"), Duration::from_secs(2));
        assert_eq!(res, Ok((404, b"{}".to_vec())));
        let request = server.join().unwrap().to_lowercase();
        assert!(request.starts_with("get /x?a=1 http/1.1"), "{request}");
        assert!(request.contains("authorization: basic abc"), "{request}");
    }

    #[test]
    fn a_closed_port_is_an_error() {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(get_local(Scheme::Http, port, "/", None, Duration::from_millis(500)).is_err());
    }
}
