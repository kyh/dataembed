//! A small Postgres client for the bridge: the frontend of Postgres's wire protocol, enough to run
//! the statements the server compiles (by the extended protocol, values bound, rows read as text),
//! to begin, commit and roll back, to stream COPY between two connections and to cancel. Messages
//! are built and read by `postgres-protocol`, the codec under tokio-postgres; tokio-postgres itself
//! reads rows in binary, which the server can't take, as it reads every value as text.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Instant;

use bytes::BytesMut;
use fallible_iterator::FallibleIterator;
use postgres_protocol::IsNull;
use postgres_protocol::authentication::md5_hash;
use postgres_protocol::authentication::sasl::{ChannelBinding, SCRAM_SHA_256, ScramSha256};
use postgres_protocol::message::backend::Message;
use postgres_protocol::message::frontend;
use rustls::pki_types::ServerName;
use rustls::pki_types::pem::PemObject;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::bridge::frames::address_problem;
use crate::bridge::protocol::{Column, Login, ServerError, SslMode, Statement, StatementResult};

const APPLICATION_NAME: &str = "dataembed-bridge";
const READ_CHUNK: usize = 64 * 1024;

/// Why a connection or a statement failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// Postgres refused, with its `ErrorResponse`: the statement, or the login.
    Server(ServerError),
    /// The socket's or TLS's: a close frame's code (`ECONNREFUSED`, `TLS`, …) and what it says.
    Connection { code: String, message: String },
}

impl Failure {
    fn connection(code: &str, message: impl Into<String>) -> Self {
        Self::Connection {
            code: code.to_owned(),
            message: message.into(),
        }
    }

    fn io(error: &std::io::Error) -> Self {
        let code = match error.kind() {
            std::io::ErrorKind::ConnectionRefused => "ECONNREFUSED",
            std::io::ErrorKind::TimedOut => "ETIMEDOUT",
            std::io::ErrorKind::UnexpectedEof | std::io::ErrorKind::ConnectionReset => "ECONNRESET",
            _ => "EHOSTUNREACH",
        };
        Self::connection(code, error.to_string())
    }

    pub fn message(&self) -> String {
        match self {
            Self::Server(fields) => fields.get("message").cloned().unwrap_or_default(),
            Self::Connection { message, .. } => message.clone(),
        }
    }

    pub fn server_code(&self) -> Option<&str> {
        match self {
            Self::Server(fields) => fields.get("code").map(String::as_str),
            Self::Connection { .. } => None,
        }
    }
}

type Outcome<T> = Result<T, Failure>;

trait Io: AsyncRead + AsyncWrite + Unpin + Send + Sync {}

impl<T: AsyncRead + AsyncWrite + Unpin + Send + Sync> Io for T {}

/// Where to connect: the address the host resolved to here, and the host the certificate names.
#[derive(Clone, Debug)]
pub struct Endpoint {
    pub address: SocketAddr,
    pub host: String,
}

impl Endpoint {
    /// `host` at the first address it resolves to here, once every one passes `address_problem`.
    pub async fn resolve(host: &str, port: u16) -> Result<Self, Failure> {
        let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
            .await
            .map_err(|error| Failure::Connection {
                code: "ENOTFOUND".into(),
                message: error.to_string(),
            })?
            .collect();
        if let Some(problem) = addresses
            .iter()
            .find_map(|address| address_problem(address.ip()))
        {
            return Err(Failure::Connection {
                code: "BLOCKED".into(),
                message: problem,
            });
        }
        let address = addresses
            .first()
            .copied()
            .ok_or_else(|| Failure::Connection {
                code: "ENOTFOUND".into(),
                message: format!("{host} resolves to no address."),
            })?;
        Ok(Self {
            address,
            host: host.to_owned(),
        })
    }
}

/// What cancels a statement running on a connection, from anywhere.
#[derive(Clone, Debug)]
pub struct Canceller {
    address: SocketAddr,
    process_id: i32,
    secret_key: i32,
}

impl Canceller {
    /// Postgres's `CancelRequest` on a connection of its own; nothing is answered.
    pub async fn cancel(&self) {
        let mut buffer = BytesMut::new();
        frontend::cancel_request(self.process_id, self.secret_key, &mut buffer);
        if let Ok(mut stream) = TcpStream::connect(self.address).await {
            let _ = stream.write_all(&buffer).await;
            let _ = stream.shutdown().await;
        }
    }
}

pub struct Connection {
    io: Box<dyn Io>,
    read: BytesMut,
    write: BytesMut,
    canceller: Canceller,
}

const ERROR_FIELDS: [(u8, &str); 18] = [
    (b'S', "severity_local"),
    (b'V', "severity"),
    (b'C', "code"),
    (b'M', "message"),
    (b'D', "detail"),
    (b'H', "hint"),
    (b'P', "position"),
    (b'p', "internal_position"),
    (b'q', "internal_query"),
    (b'W', "where"),
    (b's', "schema_name"),
    (b't', "table_name"),
    (b'c', "column_name"),
    (b'd', "type_name"),
    (b'n', "constraint_name"),
    (b'F', "file"),
    (b'L', "line"),
    (b'R', "routine"),
];

fn server_error(body: &postgres_protocol::message::backend::ErrorResponseBody) -> Failure {
    let mut fields = BTreeMap::new();
    let mut iter = body.fields();
    while let Ok(Some(field)) = iter.next() {
        if let Some((_, name)) = ERROR_FIELDS.iter().find(|(code, _)| *code == field.type_()) {
            fields.insert(
                (*name).to_owned(),
                String::from_utf8_lossy(field.value_bytes()).into_owned(),
            );
        }
    }
    Failure::Server(fields)
}

fn protocol_failure(message: &str) -> Failure {
    Failure::connection("PROTOCOL", message)
}

fn written(result: std::io::Result<()>) -> Outcome<()> {
    result.map_err(|error| Failure::io(&error))
}

fn tls_config(ca: Option<&str>) -> Outcome<Arc<rustls::ClientConfig>> {
    let mut roots = rustls::RootCertStore::empty();
    if let Some(pem) = ca {
        for certificate in rustls::pki_types::CertificateDer::pem_slice_iter(pem.as_bytes()) {
            let certificate = certificate.map_err(|error| {
                Failure::connection("TLS", format!("The CA certificate: {error}"))
            })?;
            roots
                .add(certificate)
                .map_err(|error| Failure::connection("TLS", error.to_string()))?;
        }
    } else {
        for certificate in rustls_native_certs::load_native_certs().certs {
            let _ = roots.add(certificate);
        }
    }
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|error| Failure::connection("TLS", error.to_string()))?
    .with_root_certificates(roots)
    .with_no_client_auth();
    Ok(Arc::new(config))
}

async fn negotiate_tls(
    mut tcp: TcpStream,
    endpoint: &Endpoint,
    login: &Login,
) -> Outcome<Box<dyn Io>> {
    if login.ssl_mode == SslMode::Disable {
        return Ok(Box::new(tcp));
    }
    let mut request = BytesMut::new();
    frontend::ssl_request(&mut request);
    written(tcp.write_all(&request).await)?;
    let mut answer = [0_u8; 1];
    tcp.read_exact(&mut answer)
        .await
        .map_err(|error| Failure::io(&error))?;
    if answer[0] != b'S' {
        return Err(Failure::connection(
            "TLS",
            "The database doesn't accept TLS connections: set Encryption to Off for it, or turn TLS on there.",
        ));
    }
    let name = ServerName::try_from(endpoint.host.clone())
        .map_err(|error| Failure::connection("TLS", error.to_string()))?;
    let connector = tokio_rustls::TlsConnector::from(tls_config(login.ca.as_deref())?);
    let stream = connector
        .connect(name, tcp)
        .await
        .map_err(|error| Failure::connection("TLS", error.to_string()))?;
    Ok(Box::new(stream))
}

impl Connection {
    /// Signs in as `login` with `password` (none: any password the database asks for fails as
    /// `NO_PASSWORD`); a `read_only` connection refuses writes whatever a transaction says.
    pub async fn connect(
        endpoint: &Endpoint,
        login: &Login,
        password: Option<&str>,
        read_only: bool,
    ) -> Outcome<Self> {
        let tcp = TcpStream::connect(endpoint.address)
            .await
            .map_err(|error| Failure::io(&error))?;
        let _ = tcp.set_nodelay(true);
        let io = negotiate_tls(tcp, endpoint, login).await?;
        let mut connection = Self {
            io,
            read: BytesMut::with_capacity(READ_CHUNK),
            write: BytesMut::new(),
            canceller: Canceller {
                address: endpoint.address,
                process_id: 0,
                secret_key: 0,
            },
        };
        let mut parameters = vec![
            ("user", login.user.as_str()),
            ("database", login.database.as_str()),
            ("application_name", APPLICATION_NAME),
            ("client_encoding", "UTF8"),
        ];
        if read_only {
            parameters.push(("default_transaction_read_only", "on"));
        }
        written(frontend::startup_message(parameters, &mut connection.write))?;
        connection.flush().await?;
        connection.authenticate(login, password).await?;
        Ok(connection)
    }

    #[cfg(test)]
    pub fn process_id(&self) -> i32 {
        self.canceller.process_id
    }

    pub fn canceller(&self) -> Canceller {
        self.canceller.clone()
    }

    async fn flush(&mut self) -> Outcome<()> {
        let bytes = self.write.split();
        written(self.io.write_all(&bytes).await)?;
        written(self.io.flush().await)
    }

    async fn next(&mut self) -> Outcome<Message> {
        loop {
            if let Some(message) = Message::parse(&mut self.read)
                .map_err(|error| protocol_failure(&error.to_string()))?
            {
                return Ok(message);
            }
            self.read.reserve(READ_CHUNK);
            let read = self
                .io
                .read_buf(&mut self.read)
                .await
                .map_err(|error| Failure::io(&error))?;
            if read == 0 {
                return Err(Failure::connection(
                    "ECONNRESET",
                    "The database closed the connection.",
                ));
            }
        }
    }

    async fn authenticate(&mut self, login: &Login, password: Option<&str>) -> Outcome<()> {
        let missing = || {
            Failure::connection(
                "NO_PASSWORD",
                format!(
                    "No password is saved in this Mac app for {} on {}: enter it under Settings → Data sources in the app.",
                    login.user, login.database
                ),
            )
        };
        let mut scram: Option<ScramSha256> = None;
        loop {
            match self.next().await? {
                Message::AuthenticationCleartextPassword => {
                    let password = password.ok_or_else(missing)?;
                    written(frontend::password_message(
                        password.as_bytes(),
                        &mut self.write,
                    ))?;
                    self.flush().await?;
                }
                Message::AuthenticationMd5Password(body) => {
                    let password = password.ok_or_else(missing)?;
                    let hash = md5_hash(login.user.as_bytes(), password.as_bytes(), body.salt());
                    written(frontend::password_message(hash.as_bytes(), &mut self.write))?;
                    self.flush().await?;
                }
                Message::AuthenticationSasl(body) => {
                    let password = password.ok_or_else(missing)?;
                    let mut mechanisms = body.mechanisms();
                    let mut offered = false;
                    while let Ok(Some(mechanism)) = mechanisms.next() {
                        offered |= mechanism == SCRAM_SHA_256;
                    }
                    if !offered {
                        return Err(Failure::connection(
                            "AUTH",
                            "The database asks for a sign-in this bridge doesn't speak.",
                        ));
                    }
                    let started =
                        ScramSha256::new(password.as_bytes(), ChannelBinding::unsupported());
                    written(frontend::sasl_initial_response(
                        SCRAM_SHA_256,
                        started.message(),
                        &mut self.write,
                    ))?;
                    scram = Some(started);
                    self.flush().await?;
                }
                Message::AuthenticationSaslContinue(body) => {
                    let state = scram
                        .as_mut()
                        .ok_or_else(|| protocol_failure("SCRAM out of order"))?;
                    state
                        .update(body.data())
                        .map_err(|error| Failure::connection("AUTH", error.to_string()))?;
                    written(frontend::sasl_response(state.message(), &mut self.write))?;
                    self.flush().await?;
                }
                Message::AuthenticationSaslFinal(body) => {
                    let state = scram
                        .as_mut()
                        .ok_or_else(|| protocol_failure("SCRAM out of order"))?;
                    state
                        .finish(body.data())
                        .map_err(|error| Failure::connection("AUTH", error.to_string()))?;
                }
                Message::BackendKeyData(body) => {
                    self.canceller.process_id = body.process_id();
                    self.canceller.secret_key = body.secret_key();
                }
                Message::ReadyForQuery(_) => return Ok(()),
                Message::ErrorResponse(body) => return Err(server_error(&body)),
                _ => {}
            }
        }
    }

    /// Statements the bridge itself wrote (BEGIN, COMMIT, …), by the simple protocol.
    pub async fn simple(&mut self, sql: &str) -> Outcome<()> {
        written(frontend::query(sql, &mut self.write))?;
        self.flush().await?;
        let mut failure = None;
        loop {
            match self.next().await? {
                Message::ErrorResponse(body) => failure = Some(server_error(&body)),
                Message::ReadyForQuery(_) => return failure.map_or(Ok(()), Err),
                _ => {}
            }
        }
    }

    async fn until_ready(&mut self) -> Outcome<()> {
        loop {
            if let Message::ReadyForQuery(_) = self.next().await? {
                return Ok(());
            }
        }
    }

    async fn describe(&mut self, statement: &Statement) -> Outcome<(usize, Vec<Column>)> {
        written(frontend::parse("", &statement.text, [], &mut self.write))?;
        written(frontend::describe(b'S', "", &mut self.write))?;
        frontend::sync(&mut self.write);
        self.flush().await?;
        let mut parameters = 0;
        let mut columns = Vec::new();
        loop {
            match self.next().await? {
                Message::ParameterDescription(body) => {
                    parameters = body.parameters().count().unwrap_or(0);
                }
                Message::RowDescription(body) => {
                    let mut fields = body.fields();
                    while let Ok(Some(field)) = fields.next() {
                        columns.push(Column {
                            name: field.name().to_owned(),
                            type_oid: field.type_oid(),
                        });
                    }
                }
                Message::ErrorResponse(body) => {
                    let failure = server_error(&body);
                    self.until_ready().await?;
                    return Err(failure);
                }
                Message::ReadyForQuery(_) => return Ok((parameters, columns)),
                _ => {}
            }
        }
    }

    fn bind_and_execute(&mut self, statement: &Statement, max_rows: i32) -> Outcome<()> {
        let formats = statement.params.iter().map(|_| 0_i16);
        frontend::bind(
            "",
            "",
            formats,
            statement.params.iter(),
            |value, buffer| match value {
                Some(text) => {
                    buffer.extend_from_slice(text.as_bytes());
                    Ok(IsNull::No)
                }
                None => Ok(IsNull::Yes),
            },
            [0_i16],
            &mut self.write,
        )
        .map_err(|_| protocol_failure("A value couldn't be bound."))?;
        written(frontend::execute("", max_rows, &mut self.write))?;
        frontend::sync(&mut self.write);
        Ok(())
    }

    /// One statement the server compiled: by the extended protocol, so one statement however it
    /// reads; its rows as text. Answers its result, and whether the batch stops after it (its
    /// declared parameters weren't those sent, so it didn't run).
    pub async fn execute(&mut self, statement: &Statement) -> Outcome<(StatementResult, bool)> {
        let started = Instant::now();
        let (parameters, columns) = self.describe(statement).await?;
        if statement.describe == Some(true) && parameters != statement.params.len() {
            return Ok((
                StatementResult {
                    parameters,
                    ..StatementResult::default()
                },
                true,
            ));
        }
        let stop_at = statement
            .row_cap
            .filter(|_| statement.stop_at_cap == Some(true));
        let max_rows = stop_at.map_or(0, |cap| i32::try_from(cap).unwrap_or(i32::MAX));
        self.bind_and_execute(statement, max_rows)?;
        self.flush().await?;
        let mut result = StatementResult {
            columns,
            parameters,
            ..StatementResult::default()
        };
        let mut failure = None;
        loop {
            match self.next().await? {
                Message::DataRow(body) => {
                    if statement.row_cap.is_none_or(|cap| result.rows.len() < cap) {
                        let (cells, cut) = cells_of(&body, statement.cell_chars);
                        result.truncated |= cut;
                        result.rows.push(cells);
                    } else {
                        result.truncated = true;
                    }
                }
                Message::PortalSuspended => result.truncated = true,
                Message::CommandComplete(body) => {
                    let (command, count) = tag_parts(body.tag().unwrap_or_default());
                    result.command = command;
                    result.count = count;
                }
                Message::ErrorResponse(body) => failure = Some(server_error(&body)),
                Message::ReadyForQuery(_) => break,
                _ => {}
            }
        }
        if let Some(failure) = failure {
            return Err(failure);
        }
        result.duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        Ok((result, false))
    }

    /// Starts `COPY … TO STDOUT`; read its rows with `copy_out_chunk` until it answers none.
    pub async fn copy_out(&mut self, sql: &str) -> Outcome<()> {
        written(frontend::query(sql, &mut self.write))?;
        self.flush().await?;
        loop {
            match self.next().await? {
                Message::CopyOutResponse(_) => return Ok(()),
                Message::ErrorResponse(body) => {
                    let failure = server_error(&body);
                    self.until_ready().await?;
                    return Err(failure);
                }
                _ => {}
            }
        }
    }

    pub async fn copy_out_chunk(&mut self) -> Outcome<Option<Vec<u8>>> {
        loop {
            match self.next().await? {
                Message::CopyData(body) => return Ok(Some(body.data().to_vec())),
                Message::ErrorResponse(body) => {
                    let failure = server_error(&body);
                    self.until_ready().await?;
                    return Err(failure);
                }
                Message::ReadyForQuery(_) => return Ok(None),
                _ => {}
            }
        }
    }

    /// Starts `COPY … FROM STDIN`; send rows with `copy_in_chunk`, then `copy_in_done`.
    pub async fn copy_in(&mut self, sql: &str) -> Outcome<()> {
        written(frontend::query(sql, &mut self.write))?;
        self.flush().await?;
        loop {
            match self.next().await? {
                Message::CopyInResponse(_) => return Ok(()),
                Message::ErrorResponse(body) => {
                    let failure = server_error(&body);
                    self.until_ready().await?;
                    return Err(failure);
                }
                _ => {}
            }
        }
    }

    pub async fn copy_in_chunk(&mut self, data: &[u8]) -> Outcome<()> {
        let message = frontend::CopyData::new(data).map_err(|error| Failure::io(&error))?;
        message.write(&mut self.write);
        self.flush().await
    }

    pub async fn copy_in_done(&mut self) -> Outcome<()> {
        frontend::copy_done(&mut self.write);
        self.flush().await?;
        let mut failure = None;
        loop {
            match self.next().await? {
                Message::ErrorResponse(body) => failure = Some(server_error(&body)),
                Message::ReadyForQuery(_) => return failure.map_or(Ok(()), Err),
                _ => {}
            }
        }
    }

    pub async fn terminate(mut self) {
        frontend::terminate(&mut self.write);
        let _ = self.flush().await;
        let _ = self.io.shutdown().await;
    }
}

fn cells_of(
    body: &postgres_protocol::message::backend::DataRowBody,
    chars: Option<usize>,
) -> (Vec<Option<String>>, bool) {
    let buffer = body.buffer();
    let mut cells = Vec::new();
    let mut cut = false;
    let mut ranges = body.ranges();
    while let Ok(Some(range)) = ranges.next() {
        cells.push(range.map(|range| {
            let text = String::from_utf8_lossy(&buffer[range]).into_owned();
            match chars {
                Some(limit) if text.chars().count() > limit => {
                    cut = true;
                    text.chars().take(limit).collect()
                }
                _ => text,
            }
        }));
    }
    (cells, cut)
}

/// `INSERT 0 5` → (`INSERT`, 5), `SELECT 3` → (`SELECT`, 3), `CREATE TABLE` → (`CREATE TABLE`,
/// none): the command and count as postgres.js reads them.
pub fn tag_parts(tag: &str) -> (String, Option<u64>) {
    let words: Vec<&str> = tag.split_whitespace().collect();
    let count = words.last().and_then(|word| word.parse::<u64>().ok());
    let command: Vec<&str> = words
        .iter()
        .take_while(|word| word.parse::<u64>().is_err())
        .copied()
        .collect();
    (command.join(" "), count)
}

/// Lines a chunk of COPY's text format ends: its rows.
pub fn rows_in(chunk: &[u8]) -> u64 {
    chunk
        .iter()
        .fold(0, |rows, byte| rows + u64::from(*byte == b'\n'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_command_tag_as_postgres_js_does() {
        assert_eq!(tag_parts("INSERT 0 5"), ("INSERT".into(), Some(5)));
        assert_eq!(tag_parts("SELECT 3"), ("SELECT".into(), Some(3)));
        assert_eq!(tag_parts("CREATE TABLE"), ("CREATE TABLE".into(), None));
        assert_eq!(tag_parts(""), (String::new(), None));
    }

    #[test]
    fn counts_the_rows_a_copy_chunk_ends() {
        assert_eq!(rows_in(b"1\ta\n2\tb\n3"), 2);
        assert_eq!(rows_in(b""), 0);
    }
}

/// Against a real Postgres when `TEST_POSTGRES_URL` names one (as the web app's database suites
/// do): sign-in, statements, a refusal, a cap and a copy, as the bridge runs them.
#[cfg(test)]
mod database_tests {
    use super::*;
    use crate::bridge::protocol::SslMode;

    struct Url {
        endpoint: Endpoint,
        login: Login,
        password: String,
    }

    fn url() -> Option<Url> {
        let text = std::env::var("TEST_POSTGRES_URL").ok()?;
        let rest = text.strip_prefix("postgresql://")?;
        let (credentials, place) = rest.split_once('@')?;
        let (user, password) = credentials.split_once(':')?;
        let (address, database) = place.split_once('/')?;
        Some(Url {
            endpoint: Endpoint {
                address: address.parse().ok()?,
                host: "127.0.0.1".into(),
            },
            login: Login {
                ca: None,
                database: database.split('?').next()?.to_owned(),
                host: "127.0.0.1".into(),
                port: address.rsplit_once(':')?.1.parse().ok()?,
                ssl_mode: SslMode::Disable,
                user: user.to_owned(),
            },
            password: password.to_owned(),
        })
    }

    fn statement(text: &str, params: Vec<Option<String>>) -> Statement {
        Statement {
            cell_chars: None,
            describe: Some(true),
            params,
            row_cap: None,
            stop_at_cap: None,
            text: text.into(),
        }
    }

    #[test]
    fn runs_what_the_server_sends_on_a_real_database() {
        let Some(url) = url() else {
            eprintln!("TEST_POSTGRES_URL isn't set: no database to run against");
            return;
        };
        tauri::async_runtime::block_on(async {
            let missing = Connection::connect(&url.endpoint, &url.login, None, false).await;
            assert!(
                matches!(&missing, Err(Failure::Connection { code, .. }) if code == "NO_PASSWORD"),
                "{:?}",
                missing.err()
            );
            let Ok(mut connection) =
                Connection::connect(&url.endpoint, &url.login, Some(&url.password), true).await
            else {
                panic!("no connection");
            };
            assert_eq!(connection.simple("BEGIN READ ONLY").await, Ok(()));
            let answered = connection
                .execute(&statement(
                    "SELECT $1::text AS a, NULL::text AS b, 41 + 1 AS n",
                    vec![Some("x".into())],
                ))
                .await;
            let Ok((result, stop)) = answered else {
                panic!("{answered:?}");
            };
            assert!(!stop);
            assert_eq!(
                result.rows,
                vec![vec![Some("x".into()), None, Some("42".into())]]
            );
            assert_eq!(result.columns.len(), 3);
            assert_eq!(result.command, "SELECT");
            assert_eq!(result.count, Some(1));

            let mismatched = connection
                .execute(&statement("SELECT $1::text", vec![]))
                .await;
            assert!(matches!(mismatched, Ok((ref result, true)) if result.parameters == 1));

            let capped = connection
                .execute(&Statement {
                    row_cap: Some(3),
                    stop_at_cap: Some(true),
                    cell_chars: Some(2),
                    ..statement(
                        "SELECT 'abc' || n FROM generate_series(1, 100) AS n",
                        vec![],
                    )
                })
                .await;
            let Ok((capped, _)) = capped else {
                panic!("{capped:?}");
            };
            assert_eq!(capped.rows.len(), 3);
            assert!(capped.truncated);
            assert_eq!(capped.rows[0], vec![Some("ab".into())]);

            let refused = connection
                .execute(&statement("CREATE TABLE never_made (id int)", vec![]))
                .await;
            assert_eq!(
                refused.err().as_ref().and_then(Failure::server_code),
                Some("25006")
            );
            assert_eq!(connection.simple("ROLLBACK").await, Ok(()));

            let several = connection
                .execute(&statement("SELECT 1; SELECT 2", vec![]))
                .await;
            assert_eq!(
                several.err().as_ref().and_then(Failure::server_code),
                Some("42601")
            );
            connection.terminate().await;
        });
    }

    #[test]
    fn streams_a_copy_between_two_connections() {
        let Some(url) = url() else {
            eprintln!("TEST_POSTGRES_URL isn't set: no database to run against");
            return;
        };
        tauri::async_runtime::block_on(async {
            let connect =
                || Connection::connect(&url.endpoint, &url.login, Some(&url.password), false);
            let (Ok(mut source), Ok(mut target)) = (connect().await, connect().await) else {
                panic!("no connections");
            };
            let table = format!("bridge_copy_{}", std::process::id());
            let create = format!("CREATE TABLE {table} (id int, note text)");
            assert_eq!(target.simple(&create).await, Ok(()));
            assert_eq!(target.simple("BEGIN").await, Ok(()));
            let out =
                "COPY (SELECT n, 'tab\tline ' || n FROM generate_series(1, 2500) AS n) TO STDOUT";
            assert_eq!(source.copy_out(out).await, Ok(()));
            assert_eq!(
                target.copy_in(&format!("COPY {table} FROM STDIN")).await,
                Ok(())
            );
            let mut rows = 0;
            while let Ok(Some(chunk)) = source.copy_out_chunk().await {
                rows += rows_in(&chunk);
                assert_eq!(target.copy_in_chunk(&chunk).await, Ok(()));
            }
            assert_eq!(rows, 2500);
            assert_eq!(target.copy_in_done().await, Ok(()));
            assert_eq!(target.simple("COMMIT").await, Ok(()));
            let counted = target
                .execute(&statement(&format!("SELECT count(*) FROM {table}"), vec![]))
                .await;
            let expected = vec![vec![Some("2500".to_owned())]];
            assert!(matches!(&counted, Ok((result, _)) if result.rows == expected));
            let _ = target.simple(&format!("DROP TABLE {table}")).await;
            source.terminate().await;
            target.terminate().await;
        });
    }
}
