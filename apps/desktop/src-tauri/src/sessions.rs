//! The bridge's side of a tunnel: one Postgres connection to the pairing's target, holding one
//! transaction, that runs the statements the server sends and answers each batch. Connections go
//! back to a small pool once their tunnel closes, rolled back and reset, and close after a minute
//! unused. The CLI's `apps/bridge/src/sessions.ts` does the same.

use std::collections::HashMap;
use std::future::Future;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Once, PoisonError};
use std::time::{Duration, Instant};

use tokio::sync::{Notify, mpsc};
use tokio::task::JoinSet;

use crate::frames::{self, Frame, FrameOrder, TunnelId};
use crate::pg::{Canceller, Connection, Endpoint, Failure};
use crate::protocol::{
    self, BridgeMessage, CopyReport, End, Login, MessageReader, Mode, PROTOCOL, PROTOCOL_HEADER,
    RemoteLogin, ServerError, ServerMessage, StatementResult,
};
use crate::secrets;

const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// A connection no tunnel used for this long closes.
pub const IDLE_CONNECTION: Duration = Duration::from_secs(60);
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

type Outcomes = Arc<Mutex<HashMap<String, Option<CopyReport>>>>;

/// The copies a relay runs, which stopping it ends. Each is registered before it does anything,
/// connecting included, as a task of its own: stopping aborts it with its connections (the
/// target's transaction rolls back) and answers each one's last report, which says it stopped
/// unless it had already ended. One started after the stop ends at once, reporting it stopped.
#[derive(Clone, Default)]
pub struct Copies {
    tasks: Arc<Mutex<JoinSet<()>>>,
    outcomes: Outcomes,
    stopped: Arc<AtomicBool>,
}

/// A copy's hold on its own ending: whether its relay stopped, and its last report, kept until
/// it is posted so a stop meanwhile still sends it.
pub struct Settle {
    copy: String,
    outcomes: Outcomes,
    stopped: Arc<AtomicBool>,
}

impl Settle {
    pub fn stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub fn settle(&self, report: CopyReport) {
        locked(&self.outcomes).insert(self.copy.clone(), Some(report));
    }
}

/// What the server is told of a copy the bridge stopped.
pub const STOPPED_COPY: &str =
    "The bridge stopped during the copy: run it again once the bridge runs.";

pub fn stopped_report(copy: &str) -> CopyReport {
    CopyReport::Finished {
        copy: copy.to_owned(),
        error: Some(STOPPED_COPY.to_owned()),
        rows: vec![],
    }
}

impl Copies {
    pub fn spawn<F: Future<Output = ()> + Send + 'static>(
        &self,
        copy: String,
        work: impl FnOnce(Settle) -> F,
    ) {
        locked(&self.outcomes).insert(copy.clone(), None);
        let running = work(Settle {
            copy: copy.clone(),
            outcomes: Arc::clone(&self.outcomes),
            stopped: Arc::clone(&self.stopped),
        });
        let outcomes = Arc::clone(&self.outcomes);
        let mut tasks = locked(&self.tasks);
        while tasks.try_join_next().is_some() {}
        tasks.spawn(async move {
            running.await;
            locked(&outcomes).remove(&copy);
        });
    }

    /// Waits until no copy is registered, up to `within`: whether none is.
    #[cfg(test)]
    pub async fn settled(&self, within: Duration) -> bool {
        let deadline = Instant::now() + within;
        while !locked(&self.outcomes).is_empty() && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        locked(&self.outcomes).is_empty()
    }

    /// Aborts every copy, answering each one's last report for the server.
    pub fn stop(&self) -> Vec<CopyReport> {
        self.stopped.store(true, Ordering::SeqCst);
        locked(&self.tasks).abort_all();
        locked(&self.outcomes)
            .drain()
            .map(|(copy, report)| report.unwrap_or_else(|| stopped_report(&copy)))
            .collect()
    }
}

/// Posts the last report of each copy a stop ended, as far as it can.
pub async fn report_stopped(link: &Link, reports: &[CopyReport]) {
    for report in reports {
        let _ = link.report(report).await;
    }
}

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

/// The first address `host` resolves to here, once every one passes `address_problem`.
pub async fn resolve(host: &str, port: u16) -> Result<SocketAddr, Failure> {
    let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| Failure::Connection {
            code: "ENOTFOUND".into(),
            message: error.to_string(),
        })?
        .collect();
    if let Some(problem) = addresses
        .iter()
        .find_map(|address| frames::address_problem(address.ip()))
    {
        return Err(Failure::Connection {
            code: "BLOCKED".into(),
            message: problem,
        });
    }
    addresses
        .first()
        .copied()
        .ok_or_else(|| Failure::Connection {
            code: "ENOTFOUND".into(),
            message: format!("{host} resolves to no address."),
        })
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
        let address = resolve(&login.host, login.port)
            .await
            .map_err(|failure| (failure, true))?;
        let password = secrets::password_for(&self.context.folder, &login.key());
        let endpoint = Endpoint {
            address,
            host: login.host.clone(),
        };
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
                    let context = tunnel.context.clone();
                    tunnel
                        .context
                        .copies
                        .spawn(job.copy.clone(), move |settle| {
                            crate::copy::run(context, *job, answer, settle)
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
    fn builds_clients_whatever_runs_first() {
        let first = http_client();
        let second = http_client();
        assert!(rustls::crypto::CryptoProvider::get_default().is_some());
        drop((first, second));
    }

    #[test]
    fn the_pool_hands_back_only_what_went_stale() {
        let pool = Pool::default();
        assert!(pool.stale(Instant::now()).is_empty());
        assert!(pool.take("nothing").is_none());
    }
}
