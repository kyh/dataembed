//! What Postgres this Mac seems to reach, by Postgres's own conventions, as `pnpm bridge discover`
//! finds it: a Postgres answering on localhost's ports 5432–5439, `~/.pgpass` and
//! `pg_service.conf`. It never reads a password but `.pgpass`'s, and never shows one: the bridge
//! signs in with it here (`secrets.rs`).

use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use tokio::net::TcpStream;

use crate::secrets::LoginKey;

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

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default()
}

fn pgpass_file() -> PathBuf {
    std::env::var_os("PGPASSFILE").map_or_else(|| home().join(".pgpass"), PathBuf::from)
}

fn fields_of(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut chars = line.chars();
    while let Some(char) = chars.next() {
        match char {
            '\\' => {
                if let Some(next) = chars.next() {
                    current.push(next);
                }
            }
            ':' => fields.push(std::mem::take(&mut current)),
            _ => current.push(char),
        }
    }
    fields.push(current);
    fields
}

fn named(value: Option<&String>) -> Option<String> {
    value
        .filter(|text| !text.is_empty() && text.as_str() != "*")
        .cloned()
}

/// `.pgpass` lines: host, port (a `*` is Postgres's), database and user (a `*` any), password.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PgpassLine {
    pub database: Option<String>,
    pub host: String,
    pub password: String,
    pub port: u16,
    pub user: Option<String>,
}

pub fn parse_pgpass(text: &str) -> Vec<PgpassLine> {
    text.lines()
        .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'))
        .filter_map(|line| {
            let fields = fields_of(line);
            let host = named(fields.first())?;
            let password = fields.get(4)?.clone();
            Some(PgpassLine {
                database: named(fields.get(2)),
                host,
                password,
                port: fields
                    .get(1)
                    .and_then(|port| port.parse().ok())
                    .unwrap_or(DEFAULT_PORT),
                user: named(fields.get(3)),
            })
        })
        .collect()
}

fn pgpass_lines() -> Vec<PgpassLine> {
    std::fs::read_to_string(pgpass_file())
        .map(|text| parse_pgpass(&text))
        .unwrap_or_default()
}

fn matches(line: &PgpassLine, key: &LoginKey) -> bool {
    line.host == key.host
        && line.port == key.port
        && line
            .database
            .as_ref()
            .is_none_or(|database| *database == key.database)
        && line.user.as_ref().is_none_or(|user| *user == key.user)
}

/// The first `.pgpass` line's password for `key`, as libpq picks it.
pub fn pgpass_password(key: &LoginKey) -> Option<String> {
    pgpass_lines()
        .into_iter()
        .find(|line| matches(line, key))
        .map(|line| line.password)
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
    let file = std::env::var_os("PGSERVICEFILE")
        .map_or_else(|| home().join(".pg_service.conf"), PathBuf::from);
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
    found.extend(pgpass_lines().into_iter().map(|line| Found {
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
    fn reads_pgpass_lines_with_escapes_and_wildcards() {
        let lines = parse_pgpass(
            "# mine\nlocalhost:5432:crm:kim:s3\\:cret\n*:*:*:*:x\ndb.internal:*:*:app:pw\nshort:5432\n",
        );
        assert_eq!(
            lines,
            vec![
                PgpassLine {
                    database: Some("crm".into()),
                    host: "localhost".into(),
                    password: "s3:cret".into(),
                    port: 5432,
                    user: Some("kim".into()),
                },
                PgpassLine {
                    database: None,
                    host: "db.internal".into(),
                    password: "pw".into(),
                    port: 5432,
                    user: Some("app".into()),
                },
            ]
        );
        let key = LoginKey {
            host: "db.internal".into(),
            port: 5432,
            database: "anything".into(),
            user: "app".into(),
        };
        assert!(matches(&lines[1], &key));
        assert!(!matches(&lines[0], &key));
    }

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
