//! What Postgres this Mac seems to reach, by Postgres's own conventions, as `pnpm bridge discover`
//! finds it: a Postgres answering on localhost's ports 5432–5439, `~/.pgpass` and
//! `pg_service.conf`. It never reads a password: `.pgpass` is read in `secrets.rs`, which hands
//! over only the logins it holds one for, and the bridge signs in with it there.

use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use tokio::net::TcpStream;

use crate::bridge::secrets;

const LOCAL_PORTS: std::ops::RangeInclusive<u16> = 5432..=5439;
const PROBE_TIMEOUT: Duration = Duration::from_millis(300);
const DEFAULT_PORT: u16 = 5432;

/// Mirrored by `discoveredSchema` in `apps/web/src/lib/desktop-bridge.ts`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub database: Option<String>,
    /// `.pgpass` holds a password for it, which the bridge signs in with.
    pub has_password: bool,
    pub host: String,
    pub name: String,
    pub port: u16,
    pub source: &'static str,
    pub user: Option<String>,
}

/// `pg_service.conf` sections with a host (one without is a socket a bridge can't reach).
pub fn parse_pg_service(text: &str) -> Vec<Found> {
    let mut found = Vec::new();
    let mut current: Option<(String, Vec<(String, String)>)> = None;
    let mut finish = |section: Option<(String, Vec<(String, String)>)>| {
        let Some((name, keys)) = section else {
            return;
        };
        let get = |wanted: &str| {
            keys.iter()
                .find(|(key, _)| key == wanted)
                .map(|(_, value)| value.clone())
        };
        let Some(host) = get("host").or_else(|| get("hostaddr")) else {
            return;
        };
        if host.is_empty() || host.starts_with('/') {
            return;
        }
        found.push(Found {
            database: get("dbname"),
            has_password: false,
            host,
            name,
            port: get("port")
                .and_then(|port| port.parse().ok())
                .unwrap_or(DEFAULT_PORT),
            source: "pg_service",
            user: get("user"),
        });
    };
    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('#') || line.is_empty() {
            continue;
        }
        if let Some(name) = line
            .strip_prefix('[')
            .and_then(|rest| rest.strip_suffix(']'))
        {
            finish(current.take());
            current = Some((name.trim().to_owned(), Vec::new()));
        } else if let (Some((key, value)), Some((_, keys))) =
            (line.split_once('='), current.as_mut())
        {
            keys.push((key.trim().to_lowercase(), value.trim().to_owned()));
        }
    }
    finish(current.take());
    found
}

async fn answers(port: u16) -> bool {
    matches!(
        tokio::time::timeout(PROBE_TIMEOUT, TcpStream::connect(("127.0.0.1", port))).await,
        Ok(Ok(_))
    )
}

fn pg_service() -> Vec<Found> {
    let file = std::env::var_os("PGSERVICEFILE").map_or_else(
        || {
            std::env::home_dir()
                .unwrap_or_default()
                .join(".pg_service.conf")
        },
        PathBuf::from,
    );
    std::fs::read_to_string(file)
        .map(|text| parse_pg_service(&text))
        .unwrap_or_default()
}

/// Everything found, a login once: the local ports first, then `.pgpass` and `pg_service.conf`.
pub async fn discover() -> Vec<Found> {
    let mut found = Vec::new();
    for port in LOCAL_PORTS {
        if answers(port).await {
            found.push(Found {
                database: None,
                has_password: false,
                host: "localhost".into(),
                name: format!("Postgres on port {port}"),
                port,
                source: "port",
                user: None,
            });
        }
    }
    found.extend(secrets::pgpass_logins().into_iter().map(|line| Found {
        database: line.database.clone(),
        has_password: true,
        name: format!("{}@{}", line.user.as_deref().unwrap_or("*"), line.host),
        host: line.host,
        port: line.port,
        source: "pgpass",
        user: line.user,
    }));
    found.extend(pg_service());
    let mut seen = Vec::new();
    found.retain(|entry| {
        let key = (
            entry.host.clone(),
            entry.port,
            entry.database.clone(),
            entry.user.clone(),
        );
        let fresh = !seen.contains(&key);
        seen.push(key);
        fresh
    });
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_services_with_a_host() {
        let services = parse_pg_service(
            "[crm]\nhost=localhost\nport=5433\ndbname=crm\nuser=kim\n[socket]\nhost=/tmp\n",
        );
        assert_eq!(services.len(), 1);
        assert_eq!(services[0].port, 5433);
        assert_eq!(services[0].database.as_deref(), Some("crm"));
    }
}
