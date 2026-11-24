//! The bridge's side of a tunnel: one Postgres connection to the pairing's target, holding one
//! transaction, that runs the statements the server sends and answers each batch. Connections go
//! back to a small pool once their tunnel closes, rolled back and reset, and close after a minute
//! unused. The CLI's `apps/bridge/src/sessions.ts` does the same.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tokio::sync::{Notify, mpsc};

use crate::bridge::copy::{self, Copies, STOPPED_COPY};
use crate::bridge::frames::{self, Frame, FrameOrder, TunnelId};
use crate::bridge::link::Link;
use crate::bridge::pg::{Canceller, Connection, Endpoint, Failure};
use crate::bridge::protocol::{
    self, BridgeMessage, End, Login, MessageReader, Mode, ServerError, ServerMessage,
    StatementResult,
};
use crate::bridge::secrets;

/// A connection no tunnel used for this long closes.
pub const IDLE_CONNECTION: Duration = Duration::from_secs(60);
/// What a tunnel's task needs: how to answer, and where passwords are kept.
#[derive(Clone)]
pub struct Context {
    pub copies: Copies,
    pub folder: PathBuf,
    pub link: Link,
    pub pool: Pool,
}

pub enum Incoming {
    Message(Box<ServerMessage>),
    Close,
}

/// A tunnel as the router holds it: its frames put in order and read as messages for its task.
pub struct Session {
    pub order: FrameOrder,
    pub reader: MessageReader,
    pub sender: mpsc::UnboundedSender<Incoming>,
    pub last_active: Instant,
    /// Told by the sweep: the tunnel closes.
    pub idle: Arc<Notify>,
    /// What cancels the statement it runs, once it has a connection.
    pub canceller: Arc<Mutex<Option<Canceller>>>,
}

impl Session {
    pub fn new(sender: mpsc::UnboundedSender<Incoming>, now: Instant) -> Self {
        Self {
            order: FrameOrder::default(),
            reader: MessageReader::default(),
            sender,
            last_active: now,
            idle: Arc::new(Notify::new()),
            canceller: Arc::new(Mutex::new(None)),
        }
    }
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Idle {
    connection: Connection,
    since: Instant,
}

/// Connections a closed tunnel left, by login, for the next to take.
#[derive(Clone, Default)]
pub struct Pool(Arc<Mutex<HashMap<String, Vec<Idle>>>>);

impl Pool {
    fn take(&self, key: &str) -> Option<Connection> {
        locked(&self.0)
            .get_mut(key)?
            .pop()
            .map(|idle| idle.connection)
    }

    fn put(&self, key: String, connection: Connection) {
        locked(&self.0).entry(key).or_default().push(Idle {
            connection,
            since: Instant::now(),
        });
    }

    /// The connections unused since `IDLE_CONNECTION` before `now`, out of the pool, to close.
    pub fn stale(&self, now: Instant) -> Vec<Connection> {
        let mut pool = locked(&self.0);
        let mut stale = Vec::new();
        for list in pool.values_mut() {
            let (old, fresh): (Vec<Idle>, Vec<Idle>) = std::mem::take(list)
                .into_iter()
                .partition(|idle| now.saturating_duration_since(idle.since) >= IDLE_CONNECTION);
            *list = fresh;
            stale.extend(old.into_iter().map(|idle| idle.connection));
        }
        stale
    }

    pub fn drain(&self) -> Vec<Connection> {
        locked(&self.0)
            .drain()
            .flat_map(|(_, list)| list.into_iter().map(|idle| idle.connection))
            .collect()
    }
}

const READ_ONLY_REFUSAL: &str =
    "cannot execute a write in a read-only source: it is read-only on its bridge too";

fn refusal(code: &str, message: &str) -> ServerError {
    ServerError::from([
        ("code".to_owned(), code.to_owned()),
        ("message".to_owned(), message.to_owned()),
    ])
}

fn is_auth(failure: &Failure) -> bool {
    matches!(failure.server_code(), Some("28000" | "28P01"))
}

/// Why a connection couldn't be made, as a close frame says it.
fn close_reason(failure: &Failure, login: &Login, had_password: bool) -> (String, String) {
    match failure {
        Failure::Connection { code, message } => (code.clone(), message.clone()),
        Failure::Server(_) if is_auth(failure) && !had_password => (
            protocol::NEEDS_SECRETS.into(),
            format!(
                "This Mac has no password for {} on {} at {}:{}: enter it in dataembed, and it's kept in this Mac's Keychain.",
                login.user, login.database, login.host, login.port
            ),
        ),
        Failure::Server(_) => (
            "AUTH".into(),
            format!(
                "{}. Enter the right password for {} on {} in dataembed, and it's kept in this Mac's Keychain.",
                failure.message(),
                login.user,
                login.database
            ),
        ),
    }
}

struct Tunnel {
    context: Context,
    id: TunnelId,
    seq: u32,
    closed: bool,
    connection: Option<(String, Connection)>,
    canceller: Arc<Mutex<Option<Canceller>>>,
}

impl Tunnel {
    async fn send(&mut self, message: &BridgeMessage) {
        let data = frames::data_frames(self.id, self.seq, &protocol::encode(message));
        self.seq = self
            .seq
            .wrapping_add(u32::try_from(data.len()).unwrap_or(1));
        let _ = self.context.link.post(&data).await;
    }

    async fn close(&mut self, reason: Option<(&str, &str)>) {
        if self.closed {
            return;
        }
        self.closed = true;
        let _ = self
            .context
            .link
            .post(&[Frame::close(self.id, self.seq, reason)])
            .await;
        self.seq = self.seq.wrapping_add(1);
    }

    fn endpoint_key(login: &Login, read_only: bool) -> String {
        format!("{login:?}|{read_only}")
    }

    async fn begin(&mut self, login: &Login, mode: Mode, read_only_source: bool) {
        if read_only_source && mode == Mode::ReadWrite {
            self.send(&BridgeMessage::Failed {
                error: refusal("25006", READ_ONLY_REFUSAL),
                results: vec![],
            })
            .await;
            self.close(None).await;
            return;
        }
        let key = Self::endpoint_key(login, read_only_source);
        let opened = match self.context.pool.take(&key) {
            Some(connection) => Ok((connection, true)),
            None => self.connect(login, read_only_source).await,
        };
        let mut connection = match opened {
            Ok((connection, _)) => connection,
            Err((failure, had_password)) => {
                self.fail_connecting(&failure, login, had_password).await;
                return;
            }
        };
        *locked(&self.canceller) = Some(connection.canceller());
        let begin = match mode {
            Mode::ReadOnly => "BEGIN READ ONLY ISOLATION LEVEL READ COMMITTED",
            Mode::ReadWrite => "BEGIN READ WRITE ISOLATION LEVEL READ COMMITTED",
        };
        match connection.simple(begin).await {
            Ok(()) => self.connection = Some((key, connection)),
            Err(failure) => {
                connection.terminate().await;
                self.fail_connecting(&failure, login, true).await;
            }
        }
    }

    async fn connect(
        &self,
        login: &Login,
        read_only: bool,
    ) -> Result<(Connection, bool), (Failure, bool)> {
        let endpoint = Endpoint::resolve(&login.host, login.port)
            .await
            .map_err(|failure| (failure, true))?;
        let password = secrets::password_for(&self.context.folder, &login.key());
        let had_password = password.is_some();
        Connection::connect(&endpoint, login, password.as_deref(), read_only)
            .await
            .map(|connection| (connection, had_password))
            .map_err(|failure| (failure, had_password))
    }

    async fn fail_connecting(&mut self, failure: &Failure, login: &Login, had_password: bool) {
        if let Failure::Server(error) = failure
            && !is_auth(failure)
        {
            self.send(&BridgeMessage::Failed {
                error: error.clone(),
                results: vec![],
            })
            .await;
            self.close(None).await;
            return;
        }
        let (code, message) = close_reason(failure, login, had_password);
        self.close(Some((&code, &message))).await;
    }

    async fn run(&mut self, statements: &[protocol::Statement], end: Option<End>) {
        let Some((_, connection)) = self.connection.as_mut() else {
            return;
        };
        let mut results: Vec<StatementResult> = Vec::new();
        let mut outcome = Ok(());
        for statement in statements {
            match connection.execute(statement).await {
                Ok((result, stop)) => {
                    results.push(result);
                    if stop {
                        break;
                    }
                }
                Err(failure) => {
                    outcome = Err(failure);
                    break;
                }
            }
        }
        if outcome.is_ok()
            && let Some(end) = end
        {
            outcome = connection
                .simple(match end {
                    End::Commit => "COMMIT",
                    End::Rollback => "ROLLBACK",
                })
                .await;
        }
        match outcome {
            Ok(()) => self.send(&BridgeMessage::Results { results }).await,
            Err(Failure::Server(error)) => {
                self.send(&BridgeMessage::Failed { error, results }).await;
            }
            Err(Failure::Connection { code, message }) => {
                if let Some((_, lost)) = self.connection.take() {
                    lost.terminate().await;
                }
                self.close(Some((&code, &message))).await;
            }
        }
    }

    async fn release(&mut self) {
        *locked(&self.canceller) = None;
        let Some((key, mut connection)) = self.connection.take() else {
            return;
        };
        let reset = async {
            connection.simple("ROLLBACK").await?;
            connection.simple("RESET ALL").await
        };
        if reset.await.is_ok() {
            self.context.pool.put(key, connection);
        } else {
            connection.terminate().await;
        }
    }
}

/// One tunnel's task: its messages in turn, until the server closes it, the sweep finds it idle,
/// or the app stops (which aborts the task, its connection with it).
pub async fn run_session(
    context: Context,
    id: TunnelId,
    mut receiver: mpsc::UnboundedReceiver<Incoming>,
    idle: Arc<Notify>,
    canceller: Arc<Mutex<Option<Canceller>>>,
) {
    let mut tunnel = Tunnel {
        context,
        id,
        seq: 0,
        closed: false,
        connection: None,
        canceller,
    };
    loop {
        let incoming = tokio::select! {
            incoming = receiver.recv() => incoming,
            () = idle.notified() => {
                tunnel.close(Some(("IDLE", "idle for 10 minutes"))).await;
                break;
            }
        };
        match incoming {
            None | Some(Incoming::Close) => {
                tunnel.closed = true;
                break;
            }
            Some(Incoming::Message(message)) if !tunnel.closed => match *message {
                ServerMessage::Begin {
                    login,
                    mode,
                    read_only_source,
                } => tunnel.begin(&login, mode, read_only_source).await,
                ServerMessage::Run { end, statements } => tunnel.run(&statements, end).await,
                ServerMessage::Copy { job } => {
                    let (answer, accepted) = tokio::sync::oneshot::channel();
                    let link = tunnel.context.link.clone();
                    let folder = tunnel.context.folder.clone();
                    tunnel
                        .context
                        .copies
                        .spawn(job.copy.clone(), move |settle| {
                            copy::run(link, folder, *job, answer, settle)
                        });
                    let reply = match accepted.await {
                        Ok(Ok(())) => BridgeMessage::Accepted,
                        Ok(Err(message)) => BridgeMessage::Failed {
                            error: refusal("XX000", &message),
                            results: vec![],
                        },
                        Err(_) => BridgeMessage::Failed {
                            error: refusal("XX000", STOPPED_COPY),
                            results: vec![],
                        },
                    };
                    tunnel.send(&reply).await;
                }
                ServerMessage::Password { login, password } => {
                    let reply = match secrets::save(&tunnel.context.folder, &login, &password) {
                        Ok(()) => BridgeMessage::Accepted,
                        Err(message) => BridgeMessage::Failed {
                            error: refusal("XX000", &message),
                            results: vec![],
                        },
                    };
                    tunnel.send(&reply).await;
                }
                ServerMessage::Cancel => {}
            },
            Some(Incoming::Message(_)) => {}
        }
    }
    tunnel.release().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_why_a_login_failed_naming_a_missing_password() {
        let login = Login {
            ca: None,
            database: "crm".into(),
            host: "100.101.102.103".into(),
            port: 5432,
            ssl_mode: protocol::SslMode::Disable,
            user: "kim".into(),
        };
        let refused = Failure::Server(refusal("28P01", "password authentication failed"));
        let (code, message) = close_reason(&refused, &login, false);
        assert_eq!(code, protocol::NEEDS_SECRETS);
        assert!(
            message.contains("kim on crm at 100.101.102.103:5432"),
            "{message}"
        );
        assert_eq!(close_reason(&refused, &login, true).0, "AUTH");
        let unreachable = Failure::Connection {
            code: "ECONNREFUSED".into(),
            message: "refused".into(),
        };
        assert_eq!(
            close_reason(&unreachable, &login, true),
            ("ECONNREFUSED".into(), "refused".into())
        );
    }

    #[test]
    fn the_pool_hands_back_only_what_went_stale() {
        let pool = Pool::default();
        assert!(pool.stale(Instant::now()).is_empty());
        assert!(pool.take("nothing").is_none());
    }
}
