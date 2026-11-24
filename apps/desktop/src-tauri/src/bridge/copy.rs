//! A table copy on this Mac, with no time limit but its statements': the source read in one
//! snapshot, the target written in one transaction, rows streamed by COPY from one to the other.
//! It answers once both sides connected, then runs on its own, reporting each table's rows and
//! then how it ended. The CLI's `apps/bridge/src/copy-job.ts` does the same.

use std::collections::HashMap;
use std::future::Future;
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tokio::sync::oneshot;
use tokio::task::JoinSet;

use crate::bridge::frames;
use crate::bridge::link::Link;
use crate::bridge::pg::{Connection, Endpoint, Failure};
use crate::bridge::protocol::{CopyJob, CopyReport, CopySide, Statement};
use crate::bridge::secrets;

const PROGRESS_EVERY: Duration = Duration::from_secs(1);
const HEARTBEAT: Duration = Duration::from_secs(60);

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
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

/// A copy's cloud side must be on a public address, so the server can never point this Mac at a
/// network only it reaches.
pub fn remote_problem(address: IpAddr) -> Option<String> {
    if let Some(problem) = frames::address_problem(address) {
        return Some(problem);
    }
    let private = match address {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_private() || v4.is_loopback() || (a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| v4.is_private() || v4.is_loopback())
        }
    };
    private.then(|| format!("{address} isn't a public address, which a copy's cloud side must be."))
}

async fn resolve_remote(host: &str, port: u16) -> Result<SocketAddr, String> {
    let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| error.to_string())?
        .collect();
    if let Some(problem) = addresses
        .iter()
        .find_map(|address| remote_problem(address.ip()))
    {
        return Err(problem);
    }
    addresses
        .first()
        .copied()
        .ok_or_else(|| format!("{host} resolves to no address."))
}

/// One of the server's statements, by the extended protocol: one statement however it reads.
fn one(text: &str) -> Statement {
    Statement {
        cell_chars: None,
        describe: None,
        params: vec![],
        row_cap: Some(1),
        stop_at_cap: None,
        text: text.to_owned(),
    }
}

/// A COPY the server compiled: one statement, which a `;` would make more than one.
fn single_copy(text: &str) -> bool {
    text.starts_with("COPY ") && !text.contains(';')
}

async fn open_side(
    link: &Link,
    folder: &Path,
    job: &CopyJob,
    side: &CopySide,
    read_only: bool,
) -> Result<Connection, String> {
    let failed = |failure: Failure| failure.message();
    match side {
        CopySide::Bridge { login } => {
            let endpoint = Endpoint::resolve(&login.host, login.port)
                .await
                .map_err(failed)?;
            let password = secrets::password_for(folder, &login.key());
            Connection::connect(&endpoint, login, password.as_deref(), read_only)
                .await
                .map_err(failed)
        }
        CopySide::Remote => {
            let remote = link
                .report(&CopyReport::Login {
                    copy: job.copy.clone(),
                })
                .await?
                .ok_or("The server sent no login for the copy's other side.")?;
            let endpoint = Endpoint {
                address: resolve_remote(&remote.host, remote.port).await?,
                host: remote.host.clone(),
            };
            Connection::connect(
                &endpoint,
                &remote.login(),
                Some(&remote.password),
                read_only,
            )
            .await
            .map_err(failed)
        }
    }
}

type Rows = Arc<Mutex<Vec<Option<u64>>>>;

fn set_rows(rows: &Rows, index: usize, count: u64) {
    if let Some(slot) = rows
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get_mut(index)
    {
        *slot = Some(count);
    }
}

fn rows_now(rows: &Rows) -> Vec<Option<u64>> {
    rows.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

/// Whether progress goes out now: rows moved since the last report, or a heartbeat is due.
fn due(changed: bool, since_last: Duration) -> bool {
    changed || since_last >= HEARTBEAT
}

/// Runs `work`, calling `beat` every `every` until it ends, whatever phase it is in: dropping
/// the work (the job aborted) drops the beat with it.
async fn with_heartbeat<T, B: Future<Output = ()>>(
    work: impl Future<Output = T>,
    every: Duration,
    mut beat: impl FnMut() -> B,
) -> T {
    let mut work = std::pin::pin!(work);
    let mut ticks = tokio::time::interval(every);
    ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticks.tick().await;
    loop {
        tokio::select! {
            outcome = &mut work => return outcome,
            _ = ticks.tick() => beat().await,
        }
    }
}

async fn run_rows(
    source: &mut Connection,
    target: &mut Connection,
    job: &CopyJob,
    rows: &Rows,
) -> Result<(), Failure> {
    target.simple("BEGIN").await?;
    target
        .simple(&format!(
            "SET LOCAL statement_timeout = {}",
            job.statement_timeout_ms
        ))
        .await?;
    for statement in &job.before {
        target.execute(&one(statement)).await?;
    }
    for (index, table) in job.tables.iter().enumerate() {
        set_rows(rows, index, 0);
        source.copy_out(&table.out).await?;
        target.copy_in(&table.into).await?;
        let mut count = 0;
        while let Some(chunk) = source.copy_out_chunk().await? {
            count += crate::bridge::pg::rows_in(&chunk);
            target.copy_in_chunk(&chunk).await?;
            set_rows(rows, index, count);
        }
        target.copy_in_done().await?;
    }
    for statement in &job.after {
        target.execute(&one(statement)).await?;
    }
    target.simple("COMMIT").await
}

/// The job's rows and its progress reports, every second rows move and every minute at least,
/// from its first statement to its last.
async fn run_reported(
    link: &Link,
    job: &CopyJob,
    sides: (&mut Connection, &mut Connection),
    rows: &Rows,
) -> Result<(), Failure> {
    let mut last = (rows_now(rows), Instant::now());
    with_heartbeat(
        run_rows(sides.0, sides.1, job, rows),
        PROGRESS_EVERY,
        || {
            let now = rows_now(rows);
            let send = due(now != last.0, last.1.elapsed());
            if send {
                last = (now.clone(), Instant::now());
            }
            let link = link.clone();
            let copy = job.copy.clone();
            async move {
                if send {
                    let _ = link.report(&CopyReport::Progress { copy, rows: now }).await;
                }
            }
        },
    )
    .await
}

async fn open_both(
    link: &Link,
    folder: &Path,
    job: &CopyJob,
) -> Result<(Connection, Connection), String> {
    if !job
        .tables
        .iter()
        .all(|table| single_copy(&table.out) && single_copy(&table.into))
    {
        return Err("A copy's rows move only by single COPY statements.".into());
    }
    let mut source = open_side(link, folder, job, &job.source, true).await?;
    let target = open_side(link, folder, job, &job.target, false).await?;
    source
        .simple(&format!(
            "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = {}",
            job.statement_timeout_ms
        ))
        .await
        .map_err(|failure| failure.message())?;
    Ok((source, target))
}

/// Settles the copy with its last report, then posts it: a stop while it posts still sends it.
async fn finish(link: &Link, settle: &Settle, copy: &str, report: CopyReport) {
    settle.settle(report.clone());
    if let Err(error) = link.report(&report).await {
        eprintln!("[desktop] couldn't tell the server how copy {copy} ended: {error}");
    }
}

/// One copy, from connecting to its last report, as one of the relay's copies (`Copies`), so
/// stopping the relay ends it at any step: `answer` says whether both sides connected, and the
/// server hears how it ended once (copied, failed, or stopped).
pub async fn run(
    link: Link,
    folder: PathBuf,
    job: CopyJob,
    answer: oneshot::Sender<Result<(), String>>,
    settle: Settle,
) {
    if settle.stopped() {
        let _ = answer.send(Err(STOPPED_COPY.to_owned()));
        finish(&link, &settle, &job.copy, stopped_report(&job.copy)).await;
        return;
    }
    let (mut source, mut target) = match open_both(&link, &folder, &job).await {
        Ok(sides) => sides,
        Err(message) => {
            let _ = answer.send(Err(message.clone()));
            let report = CopyReport::Finished {
                copy: job.copy.clone(),
                error: Some(message),
                rows: vec![],
            };
            finish(&link, &settle, &job.copy, report).await;
            return;
        }
    };
    let _ = answer.send(Ok(()));
    let rows: Rows = Arc::new(Mutex::new(vec![None; job.tables.len()]));
    let outcome = run_reported(&link, &job, (&mut source, &mut target), &rows).await;
    if outcome.is_err() {
        let _ = target.simple("ROLLBACK").await;
    }
    source.terminate().await;
    target.terminate().await;
    let report = CopyReport::Finished {
        copy: job.copy.clone(),
        error: outcome.err().map(|failure| failure.message()),
        rows: rows_now(&rows),
    };
    finish(&link, &settle, &job.copy, report).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cloud_side_must_be_public() {
        for address in [
            "10.0.0.5",
            "127.0.0.1",
            "100.100.1.1",
            "192.168.1.2",
            "::1",
            "fd00::1",
            "169.254.169.254",
        ] {
            let ip: IpAddr = address
                .parse()
                .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
            assert!(remote_problem(ip).is_some(), "{address}");
        }
        let public: IpAddr = "34.120.1.2"
            .parse()
            .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
        assert_eq!(remote_problem(public), None);
    }

    #[test]
    fn takes_only_single_copy_statements() {
        assert!(single_copy(
            "COPY (SELECT \"id\" FROM \"s\".\"t\") TO STDOUT"
        ));
        assert!(!single_copy("COPY t FROM STDIN; DROP TABLE t"));
        assert!(!single_copy("DELETE FROM t"));
    }

    #[test]
    fn reports_when_rows_moved_or_a_heartbeat_is_due() {
        assert!(due(true, Duration::ZERO));
        assert!(!due(false, Duration::from_secs(59)));
        assert!(due(false, HEARTBEAT));
    }

    #[test]
    fn beats_through_a_phase_that_moves_no_rows_and_stops_with_the_job() {
        let beats = Arc::new(Mutex::new(0_u32));
        let counted = Arc::clone(&beats);
        let outcome = tauri::async_runtime::block_on(async move {
            with_heartbeat(
                async {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    "done"
                },
                Duration::from_millis(20),
                move || {
                    *counted.lock().unwrap_or_else(PoisonError::into_inner) += 1;
                    async {}
                },
            )
            .await
        });
        assert_eq!(outcome, "done");
        let during = *beats.lock().unwrap_or_else(PoisonError::into_inner);
        assert!(during >= 4, "{during} beats while the work ran");
        tauri::async_runtime::block_on(async {
            tokio::time::sleep(Duration::from_millis(80)).await;
        });
        assert_eq!(
            *beats.lock().unwrap_or_else(PoisonError::into_inner),
            during,
            "none once it ended"
        );
    }

    /// Against a real Postgres when `TEST_POSTGRES_URL` names one.
    fn database() -> Option<(Endpoint, crate::bridge::protocol::Login, String)> {
        let text = std::env::var("TEST_POSTGRES_URL").ok()?;
        let rest = text.strip_prefix("postgresql://")?;
        let (credentials, place) = rest.split_once('@')?;
        let (user, password) = credentials.split_once(':')?;
        let (address, database) = place.split_once('/')?;
        Some((
            Endpoint {
                address: address.parse().ok()?,
                host: "127.0.0.1".into(),
            },
            crate::bridge::protocol::Login {
                ca: None,
                database: database.split('?').next()?.to_owned(),
                host: "127.0.0.1".into(),
                port: address.rsplit_once(':')?.1.parse().ok()?,
                ssl_mode: crate::bridge::protocol::SslMode::Disable,
                user: user.to_owned(),
            },
            password.to_owned(),
        ))
    }

    async fn scalar(connection: &mut Connection, sql: &str) -> Option<String> {
        let answered = connection.execute(&one(sql)).await.ok()?;
        answered.0.rows.first()?.first()?.clone()
    }

    #[test]
    fn a_stop_during_a_copy_ends_it_writes_nothing_and_leaves_no_connection() {
        let Some((endpoint, login, password)) = database() else {
            eprintln!("TEST_POSTGRES_URL isn't set: no database to run against");
            return;
        };
        tauri::async_runtime::block_on(async {
            let connect = || Connection::connect(&endpoint, &login, Some(&password), false);
            let (Ok(mut source), Ok(mut target), Ok(mut watcher)) =
                (connect().await, connect().await, connect().await)
            else {
                panic!("no connections");
            };
            let schema = format!("bridge_stop_{}", std::process::id());
            let made = format!("CREATE SCHEMA \"{schema}\"");
            assert_eq!(watcher.simple(&made).await, Ok(()));
            let pids = format!("{},{}", source.process_id(), target.process_id());
            let job = CopyJob {
                after: vec![],
                before: vec![format!("CREATE TABLE \"{schema}\".copied (n int, pad text)")],
                copy: "c1".into(),
                source: CopySide::Remote,
                statement_timeout_ms: 60_000,
                tables: vec![crate::bridge::protocol::CopyTable {
                    into: format!("COPY \"{schema}\".copied (n, pad) FROM STDIN"),
                    out: "COPY (SELECT n, repeat('x', 2000) FROM generate_series(1, 20000) AS n WHERE pg_sleep(0.0001)::text = '') TO STDOUT".into(),
                }],
                target: CopySide::Remote,
            };
            assert_eq!(source.simple("BEGIN READ ONLY").await, Ok(()));
            let rows: Rows = Arc::new(Mutex::new(vec![None]));
            let moved = Arc::clone(&rows);
            let copies = Copies::default();
            copies.spawn("c1".into(), move |_| async move {
                let _ = run_rows(&mut source, &mut target, &job, &moved).await;
            });
            tokio::time::sleep(Duration::from_millis(400)).await;
            assert!(
                rows_now(&rows)[0].unwrap_or(0) > 0,
                "rows were moving when it stopped"
            );
            assert_eq!(copies.stop(), vec![stopped_report("c1")]);
            let _ = watcher.simple("SELECT pg_sleep(0.5)").await;
            let left = scalar(
                &mut watcher,
                &format!("SELECT count(*) FROM pg_stat_activity WHERE pid IN ({pids})"),
            )
            .await;
            assert_eq!(left.as_deref(), Some("0"), "both connections closed");
            let table = scalar(
                &mut watcher,
                &format!("SELECT coalesce(to_regclass('\"{schema}\".copied')::text, 'none')"),
            )
            .await;
            assert_eq!(
                table.as_deref(),
                Some("none"),
                "the target's transaction rolled back"
            );
            let _ = watcher
                .simple(&format!("DROP SCHEMA \"{schema}\" CASCADE"))
                .await;
            watcher.terminate().await;
        });
    }

    fn remote_job() -> CopyJob {
        CopyJob {
            after: vec![],
            before: vec!["CREATE TABLE s.copied (n int)".into()],
            copy: "c2".into(),
            source: CopySide::Remote,
            statement_timeout_ms: 60_000,
            tables: vec![crate::bridge::protocol::CopyTable {
                into: "COPY s.copied (n) FROM STDIN".into(),
                out: "COPY (SELECT 1) TO STDOUT".into(),
            }],
            target: CopySide::Remote,
        }
    }

    fn link_to(server: SocketAddr) -> Link {
        Link {
            client: crate::bridge::link::http_client(),
            token: "deb_test".into(),
            url: format!("http://{server}"),
        }
    }

    /// One HTTP request to `listener`, answered 204: its request line and body.
    async fn one_request(listener: &tokio::net::TcpListener) -> (String, String) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let Ok((mut stream, _)) = listener.accept().await else {
            return (String::new(), String::new());
        };
        let mut read = Vec::new();
        let mut chunk = [0_u8; 4096];
        loop {
            let text = String::from_utf8_lossy(&read).into_owned();
            if let Some((head, body)) = text.split_once("\r\n\r\n") {
                let length = head
                    .lines()
                    .find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length")
                            .then(|| value.trim().parse::<usize>().ok())?
                    })
                    .unwrap_or(0);
                if body.len() >= length {
                    let _ = stream
                        .write_all(b"HTTP/1.1 204 No Content\r\ncontent-length: 0\r\n\r\n")
                        .await;
                    let line = head.lines().next().unwrap_or_default().to_owned();
                    return (line, body.to_owned());
                }
            }
            match stream.read(&mut chunk).await {
                Ok(0) | Err(_) => return (String::new(), String::new()),
                Ok(count) => read.extend_from_slice(&chunk[..count]),
            }
        }
    }

    #[test]
    fn a_stop_while_it_connects_ends_it_at_once_and_reports_it_stopped() {
        tauri::async_runtime::block_on(async {
            let Ok(server) = tokio::net::TcpListener::bind("127.0.0.1:0").await else {
                panic!("no listener");
            };
            let Ok(address) = server.local_addr() else {
                panic!("no address");
            };
            let server_link = link_to(address);
            let copies = Copies::default();
            let (answer, accepted) = oneshot::channel();
            copies.spawn("c2".into(), move |settle| {
                run(
                    server_link,
                    std::env::temp_dir(),
                    remote_job(),
                    answer,
                    settle,
                )
            });
            let asked = server.accept().await;
            assert!(
                asked.is_ok(),
                "it asked the server for the other side's login"
            );
            let stopped_at = Instant::now();
            assert_eq!(copies.stop(), vec![stopped_report("c2")]);
            assert!(accepted.await.is_err(), "the copy ended without answering");
            assert!(stopped_at.elapsed() < Duration::from_secs(1), "at once");
            assert_eq!(copies.stop(), vec![], "none left running");
        });
    }

    #[test]
    fn one_started_after_its_relay_stopped_connects_nowhere_and_reports_stopped() {
        tauri::async_runtime::block_on(async {
            let Ok(server) = tokio::net::TcpListener::bind("127.0.0.1:0").await else {
                panic!("no listener");
            };
            let Ok(address) = server.local_addr() else {
                panic!("no address");
            };
            let server_link = link_to(address);
            let copies = Copies::default();
            assert_eq!(copies.stop(), vec![]);
            let (answer, accepted) = oneshot::channel();
            copies.spawn("c2".into(), move |settle| {
                run(
                    server_link,
                    std::env::temp_dir(),
                    remote_job(),
                    answer,
                    settle,
                )
            });
            let (line, body) = one_request(&server).await;
            assert_eq!(accepted.await, Ok(Err(STOPPED_COPY.to_owned())));
            assert_eq!(
                line, "POST /api/bridge/copy HTTP/1.1",
                "its one request is its report"
            );
            let report: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            assert_eq!(
                report,
                serde_json::json!({ "copy": "c2", "error": STOPPED_COPY, "kind": "finished", "rows": [] })
            );
            assert!(
                copies.settled(Duration::from_secs(5)).await,
                "none left running"
            );
        });
    }
}
