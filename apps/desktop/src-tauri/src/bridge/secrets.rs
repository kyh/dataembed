//! The passwords the bridge signs in to its databases with, kept here: in the macOS Keychain (a
//! file only this user reads, on another system), never on the server. A person gives one in the
//! web app when a database asks for it, and the server hands it to this bridge once, to keep. A
//! login with none kept falls back to `~/.pgpass`, as libpq would.

#[cfg(not(target_os = "macos"))]
use std::collections::BTreeMap;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use serde::Deserialize;

const DEFAULT_PORT: u16 = 5432;

/// What a password is kept for: one user on one database, at its host and port as this Mac
/// reaches them.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct LoginKey {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub user: String,
}

impl LoginKey {
    fn account(&self) -> String {
        format!(
            "{}@{}:{}/{}",
            self.user, self.host, self.port, self.database
        )
    }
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
struct PgpassLine {
    database: Option<String>,
    host: String,
    password: String,
    port: u16,
    user: Option<String>,
}

fn parse_pgpass(text: &str) -> Vec<PgpassLine> {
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

fn pgpass_file() -> PathBuf {
    std::env::var_os("PGPASSFILE").map_or_else(
        || std::env::home_dir().unwrap_or_default().join(".pgpass"),
        PathBuf::from,
    )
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
fn pgpass_password(key: &LoginKey) -> Option<String> {
    pgpass_lines()
        .into_iter()
        .find(|line| matches(line, key))
        .map(|line| line.password)
}

/// A login `.pgpass` holds a password for, without the password: what discovery lists.
pub struct PgpassLogin {
    pub database: Option<String>,
    pub host: String,
    pub port: u16,
    pub user: Option<String>,
}

pub fn pgpass_logins() -> Vec<PgpassLogin> {
    pgpass_lines()
        .into_iter()
        .map(|line| PgpassLogin {
            database: line.database,
            host: line.host,
            port: line.port,
            user: line.user,
        })
        .collect()
}

#[cfg(target_os = "macos")]
const SERVICE: &str = "dataembed bridge";

#[cfg(target_os = "macos")]
fn keep(_folder: &Path, key: &LoginKey, password: &str) -> Result<(), String> {
    security_framework::passwords::set_generic_password(
        SERVICE,
        &key.account(),
        password.as_bytes(),
    )
    .map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
fn kept(_folder: &Path, key: &LoginKey) -> Option<String> {
    let bytes =
        security_framework::passwords::get_generic_password(SERVICE, &key.account()).ok()?;
    String::from_utf8(bytes).ok()
}

#[cfg(target_os = "macos")]
fn forget_all(_folder: &Path, keys: &[LoginKey]) {
    for key in keys {
        let _ = security_framework::passwords::delete_generic_password(SERVICE, &key.account());
    }
}

#[cfg(not(target_os = "macos"))]
fn passwords_file(folder: &Path) -> PathBuf {
    folder.join("bridge-passwords.json")
}

#[cfg(not(target_os = "macos"))]
fn read_file(folder: &Path) -> BTreeMap<String, String> {
    fs::read_to_string(passwords_file(folder))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
fn keep(folder: &Path, key: &LoginKey, password: &str) -> Result<(), String> {
    let mut saved = read_file(folder);
    saved.insert(key.account(), password.to_owned());
    write_private(
        &passwords_file(folder),
        &serde_json::to_string(&saved).unwrap_or_default(),
    )
}

#[cfg(not(target_os = "macos"))]
fn kept(folder: &Path, key: &LoginKey) -> Option<String> {
    read_file(folder).remove(&key.account())
}

#[cfg(not(target_os = "macos"))]
fn forget_all(folder: &Path, _keys: &[LoginKey]) {
    let _ = fs::remove_file(passwords_file(folder));
}

/// Readable by this user alone.
pub fn write_private(file: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut opened = options.open(file).map_err(|error| error.to_string())?;
    opened
        .write_all(text.as_bytes())
        .map_err(|error| error.to_string())
}

fn index_file(folder: &Path) -> PathBuf {
    folder.join("bridge-logins.json")
}

/// The logins a password is saved for, never the passwords: what the app shows as saved.
pub fn saved_logins(folder: &Path) -> Vec<LoginKey> {
    let accounts: Vec<(String, u16, String, String)> = fs::read_to_string(index_file(folder))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    accounts
        .into_iter()
        .map(|(host, port, database, user)| LoginKey {
            host,
            port,
            database,
            user,
        })
        .collect()
}

fn write_index(folder: &Path, keys: &[LoginKey]) -> Result<(), String> {
    let accounts: Vec<(&str, u16, &str, &str)> = keys
        .iter()
        .map(|key| {
            (
                key.host.as_str(),
                key.port,
                key.database.as_str(),
                key.user.as_str(),
            )
        })
        .collect();
    write_private(
        &index_file(folder),
        &serde_json::to_string(&accounts).unwrap_or_default(),
    )
}

/// Saves `password` for `key`, replacing the one saved before.
pub fn save(folder: &Path, key: &LoginKey, password: &str) -> Result<(), String> {
    keep(folder, key, password)?;
    let mut keys = saved_logins(folder);
    keys.retain(|saved| saved != key);
    keys.push(key.clone());
    write_index(folder, &keys)
}

/// The password `key` signs in with here: saved in this app, else `~/.pgpass`; none when neither.
pub fn password_for(folder: &Path, key: &LoginKey) -> Option<String> {
    kept(folder, key).or_else(|| pgpass_password(key))
}

/// Every password this app saved goes with its pairing.
pub fn forget(folder: &Path) {
    forget_all(folder, &saved_logins(folder));
    let _ = fs::remove_file(index_file(folder));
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

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn keeps_a_password_per_login_readable_by_this_user_alone() {
        let folder = std::env::temp_dir().join(format!("dataembed-secrets-{}", std::process::id()));
        let key = LoginKey {
            host: "localhost".into(),
            port: 5432,
            database: "crm".into(),
            user: "kim".into(),
        };
        assert_eq!(save(&folder, &key, "old"), Ok(()));
        assert_eq!(save(&folder, &key, "new"), Ok(()));
        assert_eq!(kept(&folder, &key), Some("new".into()));
        assert_eq!(saved_logins(&folder), vec![key.clone()]);
        let other = LoginKey {
            database: "other".into(),
            ..key.clone()
        };
        assert_eq!(kept(&folder, &other), None);
        let elsewhere = LoginKey {
            host: "100.101.102.103".into(),
            ..key.clone()
        };
        assert_eq!(
            kept(&folder, &elsewhere),
            None,
            "another host is another login"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(passwords_file(&folder))
                .map(|meta| meta.permissions().mode() & 0o777)
                .unwrap_or_default();
            assert_eq!(mode, 0o600);
        }
        forget(&folder);
        assert_eq!(kept(&folder, &key), None);
        assert_eq!(saved_logins(&folder), vec![]);
        let _ = fs::remove_dir_all(folder);
    }
}
