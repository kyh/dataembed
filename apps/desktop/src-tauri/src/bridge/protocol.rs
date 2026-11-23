//! What the server and the bridge say inside a tunnel, as `packages/contract/src/bridge/bridge-protocol.ts`
//! defines it: each side's `data` frames carry messages, each a big-endian u32 length and that
//! much JSON. The server compiles every statement and binds every value; the bridge only runs them.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::bridge::secrets::LoginKey;

/// The protocol this shell speaks; it says so on every call (`PROTOCOL_HEADER`).
pub const PROTOCOL: u32 = 3;
/// The close code of a tunnel whose database asked for a password this Mac doesn't keep: the
/// server asks a person for it and sends it here (`ServerMessage::Password`).
pub const NEEDS_SECRETS: &str = "NEEDS_SECRETS";
pub const PROTOCOL_HEADER: &str = "x-dataembed-bridge-protocol";
/// The longest message either side reads.
const MAX_MESSAGE_BYTES: usize = 32 * 1024 * 1024;

/// How the bridge signs in to a local source: its host and port as this Mac reaches them, and
/// the server's settings; the password is the one kept here.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Login {
    pub ca: Option<String>,
    pub database: String,
    pub host: String,
    pub port: u16,
    pub ssl_mode: SslMode,
    pub user: String,
}

impl Login {
    /// What its password is kept for here.
    pub fn key(&self) -> LoginKey {
        LoginKey {
            host: self.host.clone(),
            port: self.port,
            database: self.database.clone(),
            user: self.user.clone(),
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub enum SslMode {
    #[serde(rename = "verify-full")]
    VerifyFull,
    #[serde(rename = "disable")]
    Disable,
}

/// A copy's other side as the server answers it: a cloud source's whole login.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLogin {
    pub ca: Option<String>,
    pub database: String,
    pub host: String,
    pub password: String,
    pub port: u16,
    pub ssl_mode: SslMode,
    pub user: String,
}

impl RemoteLogin {
    pub fn login(&self) -> Login {
        Login {
            ca: self.ca.clone(),
            database: self.database.clone(),
            host: self.host.clone(),
            port: self.port,
            ssl_mode: self.ssl_mode,
            user: self.user.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Statement {
    pub cell_chars: Option<usize>,
    pub describe: Option<bool>,
    pub params: Vec<Option<String>>,
    pub row_cap: Option<usize>,
    pub stop_at_cap: Option<bool>,
    pub text: String,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    ReadOnly,
    ReadWrite,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum End {
    Commit,
    Rollback,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CopySide {
    Bridge { login: Login },
    Remote,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct CopyTable {
    pub into: String,
    pub out: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopyJob {
    pub after: Vec<String>,
    pub before: Vec<String>,
    pub copy: String,
    pub source: CopySide,
    pub statement_timeout_ms: u64,
    pub tables: Vec<CopyTable>,
    pub target: CopySide,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    #[serde(rename_all = "camelCase")]
    Begin {
        login: Login,
        mode: Mode,
        read_only_source: bool,
    },
    Run {
        end: Option<End>,
        statements: Vec<Statement>,
    },
    Cancel,
    Copy {
        job: Box<CopyJob>,
    },
    /// A password to keep for `login`, replacing the one kept; answered `Accepted` once saved.
    Password {
        login: LoginKey,
        password: String,
    },
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Column {
    pub name: String,
    #[serde(rename = "type")]
    pub type_oid: u32,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StatementResult {
    pub columns: Vec<Column>,
    pub command: String,
    pub count: Option<u64>,
    pub duration_ms: u64,
    pub parameters: usize,
    pub rows: Vec<Vec<Option<String>>>,
    pub truncated: bool,
}

/// Postgres's `ErrorResponse`, its fields by the names postgres.js gives them.
pub type ServerError = BTreeMap<String, String>;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BridgeMessage {
    Results {
        results: Vec<StatementResult>,
    },
    Failed {
        error: ServerError,
        results: Vec<StatementResult>,
    },
    Accepted,
}

/// What a copy posts to `/api/bridge/copy`.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CopyReport {
    Login {
        copy: String,
    },
    Progress {
        copy: String,
        rows: Vec<Option<u64>>,
    },
    Finished {
        copy: String,
        error: Option<String>,
        rows: Vec<Option<u64>>,
    },
}

pub fn encode(message: &BridgeMessage) -> Vec<u8> {
    let json = serde_json::to_vec(message).unwrap_or_default();
    let length = u32::try_from(json.len()).unwrap_or(u32::MAX);
    let mut bytes = Vec::with_capacity(json.len() + 4);
    bytes.extend_from_slice(&length.to_be_bytes());
    bytes.extend_from_slice(&json);
    bytes
}

/// Messages as a tunnel's bytes arrive, cut anywhere.
#[derive(Default)]
pub struct MessageReader {
    pending: Vec<u8>,
}

impl MessageReader {
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<ServerMessage>, String> {
        self.pending.extend_from_slice(chunk);
        let mut messages = Vec::new();
        while let Some(head) = self.pending.get(..4) {
            let length = usize::try_from(u32::from_be_bytes([head[0], head[1], head[2], head[3]]))
                .unwrap_or(usize::MAX);
            if length > MAX_MESSAGE_BYTES {
                return Err("A message is over its limit.".into());
            }
            let Some(body) = self.pending.get(4..4 + length) else {
                break;
            };
            let message =
                serde_json::from_slice(body).map_err(|error| format!("A message: {error}"))?;
            messages.push(message);
            self.pending.drain(..4 + length);
        }
        Ok(messages)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn framed(value: &serde_json::Value) -> Vec<u8> {
        let json = serde_json::to_vec(value).unwrap_or_default();
        let mut bytes = u32::try_from(json.len())
            .unwrap_or_default()
            .to_be_bytes()
            .to_vec();
        bytes.extend(json);
        bytes
    }

    #[test]
    fn reads_the_messages_the_server_sends_cut_anywhere() {
        let begin = framed(&json!({
            "type": "begin",
            "login": { "ca": null, "database": "crm", "host": "localhost", "port": 54522, "sslMode": "disable", "user": "kim" },
            "mode": "read_only",
            "readOnlySource": true,
        }));
        let run = framed(&json!({
            "type": "run",
            "end": "commit",
            "statements": [{ "params": ["1", null], "text": "SELECT $1::text, $2::text", "rowCap": 51, "stopAtCap": true }],
        }));
        let mut both = begin.clone();
        both.extend(&run);
        let mut reader = MessageReader::default();
        let (first, rest) = both.split_at(7);
        assert_eq!(reader.push(first), Ok(vec![]));
        let read = reader.push(rest).unwrap_or_default();
        assert_eq!(read.len(), 2);
        assert_eq!(
            read[0],
            ServerMessage::Begin {
                login: Login {
                    ca: None,
                    database: "crm".into(),
                    host: "localhost".into(),
                    port: 54522,
                    ssl_mode: SslMode::Disable,
                    user: "kim".into(),
                },
                mode: Mode::ReadOnly,
                read_only_source: true,
            }
        );
        let ServerMessage::Run { end, statements } = &read[1] else {
            panic!("not a run: {:?}", read[1]);
        };
        assert_eq!(*end, Some(End::Commit));
        assert_eq!(statements[0].params, vec![Some("1".into()), None]);
        assert_eq!(statements[0].row_cap, Some(51));
        assert_eq!(statements[0].stop_at_cap, Some(true));
    }

    #[test]
    fn reads_a_password_to_keep_for_one_login() {
        let mut reader = MessageReader::default();
        let read = reader
            .push(&framed(&json!({
                "type": "password",
                "login": { "database": "crm", "host": "db.internal", "port": 5433, "user": "kim" },
                "password": "s3cret",
            })))
            .unwrap_or_default();
        assert_eq!(
            read,
            vec![ServerMessage::Password {
                login: LoginKey {
                    host: "db.internal".into(),
                    port: 5433,
                    database: "crm".into(),
                    user: "kim".into(),
                },
                password: "s3cret".into(),
            }]
        );
    }

    #[test]
    fn answers_in_the_shape_the_server_parses() {
        let answer = BridgeMessage::Results {
            results: vec![StatementResult {
                columns: vec![Column {
                    name: "n".into(),
                    type_oid: 25,
                }],
                command: "SELECT".into(),
                count: Some(1),
                duration_ms: 2,
                parameters: 0,
                rows: vec![vec![Some("42".into()), None]],
                truncated: false,
            }],
        };
        let bytes = encode(&answer);
        let value: serde_json::Value = serde_json::from_slice(&bytes[4..]).unwrap_or_default();
        assert_eq!(
            value,
            json!({ "type": "results", "results": [{
                "columns": [{ "name": "n", "type": 25 }],
                "command": "SELECT",
                "count": 1,
                "durationMs": 2,
                "parameters": 0,
                "rows": [["42", null]],
                "truncated": false,
            }] })
        );
        let report = serde_json::to_value(CopyReport::Finished {
            copy: "c1".into(),
            error: None,
            rows: vec![Some(3)],
        })
        .unwrap_or_default();
        assert_eq!(
            report,
            json!({ "kind": "finished", "copy": "c1", "error": null, "rows": [3] })
        );
    }
}
