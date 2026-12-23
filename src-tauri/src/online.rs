//! Requests to the internet: GitHub for the update check, PostHog for the usage statistics. Certificates are
//! verified here, unlike in `http.rs`, which only ever talks to this computer.

use std::sync::OnceLock;
use std::time::Duration;

use ureq::tls::{TlsConfig, TlsProvider};
use ureq::Agent;

/// Largest answer read. A GitHub release is a few kB.
const MAX_BODY: u64 = 4 * 1024 * 1024;

fn new_agent(https_only: bool) -> Agent {
    Agent::config_builder()
        .tls_config(TlsConfig::builder().provider(TlsProvider::Rustls).build())
        .https_only(https_only)
        .http_status_as_error(false)
        .max_redirects(3)
        .user_agent(concat!("JukeAPM/", env!("CARGO_PKG_VERSION")))
        .build()
        .into()
}

fn agent() -> &'static Agent {
    static AGENT: OnceLock<Agent> = OnceLock::new();
    AGENT.get_or_init(|| new_agent(true))
}

/// Status code and body. `Err` only when no complete answer arrived in time.
pub fn get(url: &str, accept: &str, timeout: Duration) -> Result<(u16, Vec<u8>), String> {
    get_with(agent(), url, accept, timeout)
}

fn get_with(agent: &Agent, url: &str, accept: &str, timeout: Duration) -> Result<(u16, Vec<u8>), String> {
    let req = agent.get(url).header("Accept", accept).config().timeout_global(Some(timeout)).build();
    let mut res = req.call().map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let body = res.body_mut().with_config().limit(MAX_BODY).read_to_vec().map_err(|e| e.to_string())?;
    Ok((status, body))
}

/// Status code of the answer.
pub fn post_json(url: &str, body: &str, timeout: Duration) -> Result<u16, String> {
    post_with(agent(), url, body, timeout)
}

fn post_with(agent: &Agent, url: &str, body: &str, timeout: Duration) -> Result<u16, String> {
    let req = agent.post(url).header("Content-Type", "application/json").config().timeout_global(Some(timeout)).build();
    Ok(req.send(body).map_err(|e| e.to_string())?.status().as_u16())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A local server that answers one request, or takes it and never answers.
    fn serve_once(response: Option<&'static str>) -> (String, std::thread::JoinHandle<String>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x", server.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut request = String::new();
            let mut buf = [0u8; 4096];
            while !request.contains("\r\n\r\n") || (request.starts_with("POST") && !request.ends_with('}')) {
                let n = s.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                request.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            match response {
                Some(r) => s.write_all(r.as_bytes()).unwrap(),
                None => std::thread::sleep(Duration::from_millis(400)),
            }
            request
        });
        (url, handle)
    }

    #[test]
    fn get_sends_the_headers_and_returns_status_and_body() {
        let (url, server) = serve_once(Some("HTTP/1.1 403 Forbidden\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"));
        let res = get_with(&new_agent(false), &url, "application/vnd.github+json", Duration::from_secs(5));
        assert_eq!(res, Ok((403, b"{}".to_vec())));
        let request = server.join().unwrap().to_lowercase();
        assert!(request.contains("accept: application/vnd.github+json"), "{request}");
        assert!(request.contains(concat!("user-agent: jukeapm/", env!("CARGO_PKG_VERSION"))), "{request}");
    }

    #[test]
    fn post_sends_json() {
        let (url, server) = serve_once(Some("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
        assert_eq!(post_with(&new_agent(false), &url, "{\"a\":1}", Duration::from_secs(5)), Ok(200));
        let request = server.join().unwrap();
        assert!(request.to_lowercase().contains("content-type: application/json"), "{request}");
        assert!(request.ends_with("{\"a\":1}"), "{request}");
    }

    #[test]
    fn a_server_that_does_not_answer_times_out() {
        let (url, server) = serve_once(None);
        assert!(get_with(&new_agent(false), &url, "*/*", Duration::from_millis(50)).unwrap_err().contains("timeout"));
        server.join().unwrap();
    }

    #[test]
    fn plain_http_is_refused() {
        assert!(get("http://127.0.0.1:9/x", "*/*", Duration::from_millis(500)).unwrap_err().contains("https"));
    }
}
