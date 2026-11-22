//! A table copy on this Mac, with no time limit but its statements': the source read in one
//! snapshot, the target written in one transaction, rows streamed by COPY from one to the other.
//! It answers once both sides connected, then runs on its own, reporting each table's rows and
//! then how it ended. The CLI's `apps/bridge/src/copy-job.ts` does the same.

use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

use crate::frames;
use crate::pg::{Connection, Endpoint, Failure};
use crate::protocol::{CopyJob, CopyReport, CopySide, Statement};
use crate::secrets::{self, LoginKey};
use crate::sessions::{Context, resolve};

const PROGRESS_EVERY: Duration = Duration::from_secs(1);
const HEARTBEAT: Duration = Duration::from_secs(60);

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
    context: &Context,
    job: &CopyJob,
    side: &CopySide,
    read_only: bool,
) -> Result<Connection, String> {
    let failed = |failure: Failure| failure.message();
    match side {
        CopySide::Bridge { login } => {
            let address = resolve(&context.target_host, context.target_port)
                .await
                .map_err(failed)?;
            let password = secrets::password_for(
                &context.folder,
                &LoginKey {
                    host: context.target_host.clone(),
                    port: context.target_port,
                    database: login.database.clone(),
                    user: login.user.clone(),
                },
            );
            let endpoint = Endpoint {
                address,
                host: context.target_host.clone(),
            };
            Connection::connect(&endpoint, login, password.as_deref(), read_only)
                .await
                .map_err(failed)
        }
        CopySide::Remote => {
            let remote = context
                .link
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

struct Progress {
    context: Context,
    copy: String,
    rows: Vec<Option<u64>>,
    sent: Instant,
}

impl Progress {
    async fn report(&mut self, force: bool) {
        if force || self.sent.elapsed() >= PROGRESS_EVERY {
            self.sent = Instant::now();
            let _ = self
                .context
                .link
                .report(&CopyReport::Progress {
                    copy: self.copy.clone(),
                    rows: self.rows.clone(),
                })
                .await;
        }
    }
}

async fn run_rows(
    source: &mut Connection,
    target: &mut Connection,
    job: &CopyJob,
    progress: &mut Progress,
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
    let mut beat = Instant::now();
    for (index, table) in job.tables.iter().enumerate() {
        progress.rows[index] = Some(0);
        progress.report(true).await;
        source.copy_out(&table.out).await?;
        target.copy_in(&table.into).await?;
        let mut rows = 0;
        while let Some(chunk) = source.copy_out_chunk().await? {
            rows += crate::pg::rows_in(&chunk);
            target.copy_in_chunk(&chunk).await?;
            progress.rows[index] = Some(rows);
            let heartbeat = beat.elapsed() >= HEARTBEAT;
            if heartbeat {
                beat = Instant::now();
            }
            progress.report(heartbeat).await;
        }
        target.copy_in_done().await?;
    }
    for statement in &job.after {
        target.execute(&one(statement)).await?;
    }
    target.simple("COMMIT").await
}

/// Connects both sides of `job` and starts it, or says why it can't.
pub async fn start(context: Context, job: CopyJob) -> Result<(), String> {
    if !job
        .tables
        .iter()
        .all(|table| single_copy(&table.out) && single_copy(&table.into))
    {
        return Err("A copy's rows move only by single COPY statements.".into());
    }
    let mut source = open_side(&context, &job, &job.source, true).await?;
    let mut target = open_side(&context, &job, &job.target, false).await?;
    source
        .simple(&format!(
            "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = {}",
            job.statement_timeout_ms
        ))
        .await
        .map_err(|failure| failure.message())?;
    tauri::async_runtime::spawn(async move {
        let mut progress = Progress {
            context: context.clone(),
            copy: job.copy.clone(),
            rows: vec![None; job.tables.len()],
            sent: Instant::now(),
        };
        let outcome = run_rows(&mut source, &mut target, &job, &mut progress).await;
        if outcome.is_err() {
            let _ = target.simple("ROLLBACK").await;
        }
        source.terminate().await;
        target.terminate().await;
        let finished = CopyReport::Finished {
            copy: job.copy.clone(),
            error: outcome.err().map(|failure| failure.message()),
            rows: progress.rows.clone(),
        };
        if let Err(error) = context.link.report(&finished).await {
            eprintln!(
                "[desktop] couldn't tell the server how copy {} ended: {error}",
                job.copy
            );
        }
    });
    Ok(())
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
}
