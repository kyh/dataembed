//! How the bridge reaches the server for one pairing: authenticated posts to `/api/bridge/*`,
//! frames split to fit what the server takes, and a copy's reports.

use std::sync::Once;
use std::time::Duration;

use crate::bridge::frames::{self, Frame};
use crate::bridge::protocol::{CopyReport, PROTOCOL, PROTOCOL_HEADER, RemoteLogin};

const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// The most a post carries, half the server's limit (`MAX_BODY_BYTES`).
const POST_BYTES: usize = 1024 * 1024;

static TLS_PROVIDER: Once = Once::new();

/// The one way this app builds an HTTP client. reqwest comes without a TLS provider of its own
/// (the updater's `rustls-no-provider`), and one built before a provider is installed panics, so
/// this installs ring first, once, whoever asks first (a test included).
pub fn http_client() -> reqwest::Client {
    TLS_PROVIDER.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    reqwest::Client::new()
}

/// How this app reaches the server for one pairing.
#[derive(Clone)]
pub struct Link {
    pub client: reqwest::Client,
    pub token: String,
    pub url: String,
}

impl Link {
    pub fn endpoint(&self, path: &str) -> String {
        format!("{}/api/bridge/{path}", self.url)
    }

    pub fn request(&self, path: &str) -> reqwest::RequestBuilder {
        self.client
            .post(self.endpoint(path))
            .bearer_auth(&self.token)
            .header(PROTOCOL_HEADER, PROTOCOL.to_string())
            .timeout(CALL_TIMEOUT)
    }

    /// Frames to the server, as many posts as they need.
    pub async fn post(&self, frames: &[Frame]) -> Result<(), String> {
        let mut start = 0;
        while start < frames.len() {
            let mut end = start;
            let mut size = 0;
            while end < frames.len()
                && (end == start || size + frames[end].payload.len() <= POST_BYTES)
            {
                size += frames[end].payload.len();
                end += 1;
            }
            self.request("frames")
                .header("content-type", "application/octet-stream")
                .body(frames::encode(&frames[start..end]))
                .send()
                .await
                .and_then(reqwest::Response::error_for_status)
                .map_err(|error| error.to_string())?;
            start = end;
        }
        Ok(())
    }

    /// A copy's report; a login report answers the copy's other side.
    pub async fn report(&self, report: &CopyReport) -> Result<Option<RemoteLogin>, String> {
        let response = self
            .request("copy")
            .json(report)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| error.to_string())?;
        match report {
            CopyReport::Login { .. } => response
                .json()
                .await
                .map(Some)
                .map_err(|error| error.to_string()),
            _ => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_clients_whatever_runs_first() {
        let first = http_client();
        let second = http_client();
        assert!(rustls::crypto::CryptoProvider::get_default().is_some());
        drop((first, second));
    }
}
