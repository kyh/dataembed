//! The bridge in the Mac app: what `pnpm bridge run` does, while the app is open. The page pairs it
//! (`pair_bridge`), the shell claims the code from the origin its window shows and keeps the
//! credential in a file only this user reads, and runs every transaction the server sends on
//! connections to the host and port the pairing names, and nowhere else (`sessions.rs`), signing
//! in with the passwords saved in the Keychain (`save_bridge_password`, `secrets.rs`), never on the
//! server. The page reads what it is doing through `bridge_state` and the `bridge-state` event
//! (`apps/web/src/lib/desktop-bridge.ts`). As the CLI does, it closes a tunnel idle for ten
//! minutes, a pooled connection unused for one, and tells the server as the app quits.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview};
use tokio::sync::mpsc;
use tokio::task::JoinSet;

use crate::discover::{self, Found};
use crate::frames::{Frame, FrameKind, FrameReader, TunnelId};
use crate::protocol::{PROTOCOL, PROTOCOL_HEADER, ServerMessage};
use crate::secrets::{self, LoginKey};
use crate::sessions::{self, Context, Copies, Incoming, Link, Pool, Session};

/// The event the web app listens for (`apps/web/src/lib/desktop-bridge.ts`).
const BRIDGE_STATE_EVENT: &str = "bridge-state";
/// Above the server's hold of a poll (`BRIDGE_POLL_HOLD_MS`).
const POLL_TIMEOUT: Duration = Duration::from_secs(45);
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_BACKOFF_SECS: u64 = 30;
/// The CLI's `IDLE_TUNNEL_MS` and `SWEEP_MS`: a connection nothing crossed for this long is closed,
/// so a client that left one open doesn't hold the database's slot for good.
const IDLE_TUNNEL: Duration = Duration::from_secs(10 * 60);
const SWEEP_EVERY: Duration = Duration::from_secs(30);
/// What the app waits, as it quits, for the server to hear the bridge stopped.
const STOP_TIMEOUT: Duration = Duration::from_secs(3);

/// Mirrored by `bridgeStateSchema` in `apps/web/src/lib/desktop-bridge.ts`, which parses it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum BridgeState {
    Unpaired,
    Running {
        name: String,
        target: String,
        tunnels: usize,
        workspace: String,
    },
    Reconnecting {
        message: String,
        name: String,
        target: String,
    },
    Error {
        message: String,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Target {
    host: String,
    port: u16,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct PairedBridge {
    id: String,
    name: String,
    target: Target,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Workspace {
    name: String,
    slug: String,
}

/// What the server answers a claimed code (`bridgeClaimSchema`).
#[derive(Deserialize)]
struct Claim {
    bridge: PairedBridge,
    token: String,
    workspace: Workspace,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Pairing {
    bridge: PairedBridge,
    token: String,
    url: String,
    workspace: Workspace,
}

impl Pairing {
    fn target(&self) -> String {
        format!("{}:{}", self.bridge.target.host, self.bridge.target.port)
    }

    fn link(&self, client: &reqwest::Client) -> Link {
        Link {
            client: client.clone(),
            token: self.token.clone(),
            url: self.url.clone(),
        }
    }
}

type Tunnels = Arc<Mutex<HashMap<TunnelId, Session>>>;

/// The tunnels nothing crossed for `IDLE_TUNNEL` by `now`.
fn idle_tunnels(tunnels: &HashMap<TunnelId, Session>, now: Instant) -> Vec<TunnelId> {
    tunnels
        .iter()
        .filter(|(_, tunnel)| now.saturating_duration_since(tunnel.last_active) >= IDLE_TUNNEL)
        .map(|(id, _)| *id)
        .collect()
}

/// Every tunnel's task, each holding its connection to the database, so stopping ends them all:
/// a tunnel the server closed leaves the map before its task ends.
type Tasks = Arc<Mutex<JoinSet<()>>>;

#[derive(Clone, Default)]
struct Relay {
    tunnels: Tunnels,
    tasks: Tasks,
    pool: Pool,
    copies: Copies,
}

/// A pairing relaying: its poll loop, the sweep of its idle tunnels, and the tunnels themselves.
struct Running {
    pairing: Pairing,
    pump: JoinHandle<()>,
    sweep: JoinHandle<()>,
    relay: Relay,
}

/// What stopping a pairing ended, for the server to hear.
struct Stopped {
    copies: Vec<String>,
    pairing: Pairing,
    tunnels: Vec<TunnelId>,
}

pub struct Bridges {
    client: reqwest::Client,
    state: Mutex<BridgeState>,
    running: Mutex<Option<Running>>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Bridges {
    pub fn new() -> Self {
        // reqwest comes without a TLS provider of its own (the updater's `rustls-no-provider`), and
        // a client built before one is installed panics: the updater installs ring only as it checks
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        Self {
            client: reqwest::Client::new(),
            state: Mutex::new(BridgeState::Unpaired),
            running: Mutex::new(None),
        }
    }

    /// Stops relaying, every tunnel's connection to the database and every copy with it
    /// (unpairing, pairing again, quitting), answering what was running so its caller can tell
    /// the server.
    fn stop_running(&self) -> Option<Stopped> {
        let running = locked(&self.running).take()?;
        running.pump.abort();
        running.sweep.abort();
        locked(&running.relay.tasks).abort_all();
        let copies = running.relay.copies.stop();
        drop(running.relay.pool.drain());
        let tunnels = locked(&running.relay.tunnels)
            .drain()
            .map(|(id, _)| id)
            .collect();
        Some(Stopped {
            copies,
            pairing: running.pairing,
            tunnels,
        })
    }
}

fn publish<R: Runtime>(app: &AppHandle<R>, state: BridgeState) -> BridgeState {
    *locked(&app.state::<Bridges>().state) = state.clone();
    if let Err(error) = app.emit(BRIDGE_STATE_EVENT, &state) {
        eprintln!("[desktop] could not send the bridge state: {error}");
    }
    state
}

fn app_folder<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_data_dir().ok()
}

fn pairing_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app_folder(app).map(|dir| dir.join("bridge.json"))
}

fn read_pairing<R: Runtime>(app: &AppHandle<R>) -> Option<Pairing> {
    let text = fs::read_to_string(pairing_file(app)?).ok()?;
    serde_json::from_str(&text).ok()
}

/// Readable by this user alone: the credential relays a database.
fn write_pairing<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing) -> Result<(), String> {
    let file =
        pairing_file(app).ok_or("The app has no folder of its own to keep the pairing in.")?;
    let text = serde_json::to_string_pretty(pairing).map_err(|error| error.to_string())?;
    secrets::write_private(&file, &text)
}

fn context_of<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing, relay: &Relay) -> Context {
    Context {
        copies: relay.copies.clone(),
        folder: app_folder(app).unwrap_or_default(),
        link: pairing.link(&app.state::<Bridges>().client),
        pool: relay.pool.clone(),
        target_host: pairing.bridge.target.host.clone(),
        target_port: pairing.bridge.target.port,
    }
}

fn open_session<R: Runtime>(
    app: &AppHandle<R>,
    pairing: &Pairing,
    relay: &Relay,
    tunnel: TunnelId,
) -> Session {
    let (sender, receiver) = mpsc::unbounded_channel();
    let session = Session::new(sender, Instant::now());
    let idle = Arc::clone(&session.idle);
    let canceller = Arc::clone(&session.canceller);
    let context = context_of(app, pairing, relay);
    let tunnels = Arc::clone(&relay.tunnels);
    let mut tasks = locked(&relay.tasks);
    while tasks.try_join_next().is_some() {}
    tasks.spawn(async move {
        sessions::run_session(context, tunnel, receiver, idle, canceller).await;
        locked(&tunnels).remove(&tunnel);
    });
    session
}

fn deliver(session: &mut Session, frame: Frame) -> bool {
    let Ok(ready) = session.order.accept(frame) else {
        let _ = session.sender.send(Incoming::Close);
        return false;
    };
    for each in ready {
        match each.kind {
            FrameKind::Open => {}
            FrameKind::Close => {
                let _ = session.sender.send(Incoming::Close);
                return false;
            }
            FrameKind::Data => {
                let Ok(messages) = session.reader.push(&each.payload) else {
                    let _ = session.sender.send(Incoming::Close);
                    return false;
                };
                for message in messages {
                    if message == ServerMessage::Cancel {
                        if let Some(canceller) = locked(&session.canceller).clone() {
                            tauri::async_runtime::spawn(async move { canceller.cancel().await });
                        }
                    } else if session
                        .sender
                        .send(Incoming::Message(Box::new(message)))
                        .is_err()
                    {
                        return false;
                    }
                }
            }
        }
    }
    true
}

/// Each frame to its tunnel, in order; a tunnel the server opens gets a task of its own.
fn route<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing, relay: &Relay, frame: Frame) {
    let mut open = locked(&relay.tunnels);
    let tunnel = frame.tunnel;
    if !open.contains_key(&tunnel) {
        if frame.kind != FrameKind::Open || frame.seq != 0 {
            if frame.kind != FrameKind::Close {
                let link = pairing.link(&app.state::<Bridges>().client);
                tauri::async_runtime::spawn(async move {
                    let lost = Frame::abort(tunnel, "LOST", "The bridge restarted.");
                    let _ = link.post(&[lost]).await;
                });
            }
            return;
        }
        open.insert(tunnel, open_session(app, pairing, relay, tunnel));
    }
    let Some(entry) = open.get_mut(&tunnel) else {
        return;
    };
    entry.last_active = Instant::now();
    if !deliver(entry, frame) {
        open.remove(&tunnel);
    }
}

enum PollEnd {
    /// The credential no longer works, or this app is older than the server: its message says.
    Refused(String),
    Failed(String),
}

fn running(pairing: &Pairing, tunnels: usize) -> BridgeState {
    BridgeState::Running {
        name: pairing.bridge.name.clone(),
        target: pairing.target(),
        tunnels,
        workspace: pairing.workspace.name.clone(),
    }
}

#[derive(Deserialize)]
struct Refusal {
    message: String,
}

async fn poll_once<R: Runtime>(
    app: &AppHandle<R>,
    pairing: &Pairing,
    relay: &Relay,
) -> Result<(), PollEnd> {
    let client = app.state::<Bridges>().client.clone();
    let mut response = pairing
        .link(&client)
        .request("poll")
        .timeout(POLL_TIMEOUT)
        .send()
        .await
        .map_err(|error| PollEnd::Failed(error.to_string()))?;
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err(PollEnd::Refused(
            "This app's pairing was revoked: pair it again from Settings → Data sources.".into(),
        ));
    }
    if status == reqwest::StatusCode::UPGRADE_REQUIRED {
        let refusal = response
            .json::<Refusal>()
            .await
            .map(|refusal| refusal.message);
        return Err(PollEnd::Refused(refusal.unwrap_or_else(|_| {
            "This app's bridge is older than the server: update the app.".into()
        })));
    }
    if !status.is_success() {
        return Err(PollEnd::Failed(format!("the server answered {status}")));
    }
    publish(app, running(pairing, locked(&relay.tunnels).len()));
    let mut reader = FrameReader::default();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| PollEnd::Failed(error.to_string()))?
    {
        let frames = reader
            .push(&chunk)
            .map_err(|error| PollEnd::Failed(error.to_string()))?;
        for frame in frames {
            route(app, pairing, relay, frame);
        }
    }
    Ok(())
}

async fn sweep(relay: Relay) {
    loop {
        tokio::time::sleep(SWEEP_EVERY).await;
        {
            let open = locked(&relay.tunnels);
            for tunnel in idle_tunnels(&open, Instant::now()) {
                if let Some(entry) = open.get(&tunnel) {
                    entry.idle.notify_one();
                }
            }
        }
        for connection in relay.pool.stale(Instant::now()) {
            connection.terminate().await;
        }
    }
}

async fn pump<R: Runtime>(app: AppHandle<R>, pairing: Pairing, relay: Relay) {
    let mut failures: u32 = 0;
    loop {
        match poll_once(&app, &pairing, &relay).await {
            Ok(()) => failures = 0,
            Err(PollEnd::Refused(message)) => {
                publish(&app, BridgeState::Error { message });
                return;
            }
            Err(PollEnd::Failed(message)) => {
                failures = failures.saturating_add(1);
                let wait = MAX_BACKOFF_SECS.min(2_u64.pow(failures.min(5)));
                publish(
                    &app,
                    BridgeState::Reconnecting {
                        message: format!("{message}; trying again in {wait}s"),
                        name: pairing.bridge.name.clone(),
                        target: pairing.target(),
                    },
                );
                tokio::time::sleep(Duration::from_secs(wait)).await;
            }
        }
    }
}

/// Tells the server the copies a stop ended stopped, in the background.
fn report_stopped_later(client: &reqwest::Client, stopped: Option<Stopped>) {
    let Some(stopped) = stopped.filter(|stopped| !stopped.copies.is_empty()) else {
        return;
    };
    let link = stopped.pairing.link(client);
    tauri::async_runtime::spawn(async move {
        sessions::report_stopped(&link, &stopped.copies).await;
    });
}

fn start<R: Runtime>(app: &AppHandle<R>, pairing: Pairing) {
    let bridges = app.state::<Bridges>();
    report_stopped_later(&bridges.client, bridges.stop_running());
    publish(app, running(&pairing, 0));
    let relay = Relay::default();
    let pump = tauri::async_runtime::spawn(pump(app.clone(), pairing.clone(), relay.clone()));
    let sweep = tauri::async_runtime::spawn(sweep(relay.clone()));
    *locked(&bridges.running) = Some(Running {
        pairing,
        pump,
        sweep,
        relay,
    });
}

/// As the app quits, what the CLI does as it stops: each open connection aborted and the bridge
/// marked stopped, so the server says so at once rather than when the poll's hold runs out.
pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    let bridges = app.state::<Bridges>();
    let Some(stopped) = bridges.stop_running() else {
        return;
    };
    let link = stopped.pairing.link(&bridges.client);
    let told = tauri::async_runtime::block_on(tokio::time::timeout(STOP_TIMEOUT, async {
        if !stopped.tunnels.is_empty() {
            let aborted: Vec<Frame> = stopped
                .tunnels
                .iter()
                .map(|tunnel| Frame::abort(*tunnel, "STOPPED", "The bridge stopped."))
                .collect();
            let _ = link.post(&aborted).await;
        }
        sessions::report_stopped(&link, &stopped.copies).await;
        link.request("stop")
            .timeout(STOP_TIMEOUT)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
    }));
    if !matches!(told, Ok(Ok(_))) {
        eprintln!("[desktop] could not tell the server the bridge stopped");
    }
}

/// At launch: a pairing kept from before relays again while the app is open.
pub fn resume<R: Runtime>(app: &AppHandle<R>) {
    if let Some(pairing) = read_pairing(app) {
        start(app, pairing);
    }
}

/// The origin the asking page is on, which the capability lets alone call these commands.
fn page_origin<R: Runtime>(webview: &Webview<R>) -> Option<String> {
    let url = webview.url().ok()?;
    Some(url.origin().ascii_serialization())
}

async fn claim<R: Runtime>(
    app: &AppHandle<R>,
    webview: &Webview<R>,
    code: &str,
) -> Result<Pairing, String> {
    let url = page_origin(webview).ok_or("The app's window shows no page of dataembed's.")?;
    let response = app
        .state::<Bridges>()
        .client
        .post(format!("{url}/api/bridge/pair"))
        .header(PROTOCOL_HEADER, PROTOCOL.to_string())
        .json(&serde_json::json!({ "code": code }))
        .timeout(CALL_TIMEOUT)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if response.status() == reqwest::StatusCode::UPGRADE_REQUIRED {
        let refusal = response.json::<Refusal>().await;
        return Err(refusal.map_or_else(
            |_| "This app's bridge is older than the server: update the app.".into(),
            |refusal| refusal.message,
        ));
    }
    if !response.status().is_success() {
        return Err("This code isn't valid or has expired: make a new one.".into());
    }
    let claimed: Claim = response.json().await.map_err(|error| error.to_string())?;
    Ok(Pairing {
        bridge: claimed.bridge,
        token: claimed.token,
        url,
        workspace: claimed.workspace,
    })
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command's arguments are owned: Tauri builds each one from the request"
)]
pub fn bridge_state(bridges: State<'_, Bridges>) -> BridgeState {
    locked(&bridges.state).clone()
}

/// Claims `code` for this app, keeps the credential, and relays from now on while it is open.
#[tauri::command]
pub async fn pair_bridge(app: AppHandle, webview: Webview, code: String) -> BridgeState {
    let paired = claim(&app, &webview, &code).await.and_then(|pairing| {
        write_pairing(&app, &pairing)?;
        Ok(pairing)
    });
    match paired {
        Ok(pairing) => {
            start(&app, pairing);
            locked(&app.state::<Bridges>().state).clone()
        }
        Err(message) => BridgeState::Error { message },
    }
}

/// Gives up the pairing here and tells the server, which revokes it.
#[tauri::command]
pub async fn unpair_bridge(app: AppHandle) -> BridgeState {
    let stopped = app.state::<Bridges>().stop_running();
    if let Some(pairing) = read_pairing(&app) {
        let link = pairing.link(&app.state::<Bridges>().client);
        if let Some(stopped) = stopped {
            sessions::report_stopped(&link, &stopped.copies).await;
        }
        let _ = link.request("unpair").send().await;
    }
    if let Some(file) = pairing_file(&app) {
        let _ = fs::remove_file(file);
    }
    if let Some(folder) = app_folder(&app) {
        secrets::forget(&folder);
    }
    publish(&app, BridgeState::Unpaired)
}

/// Mirrored by `passwordOutcomeSchema` in `apps/web/src/lib/desktop-bridge.ts`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum PasswordOutcome {
    Saved,
    Error { message: String },
}

/// Saves a database's password in the Keychain, for the login on this app's paired target: the
/// page hands it here, and the server never sees it.
#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command's arguments are owned: Tauri builds each one from the request"
)]
pub fn save_bridge_password(
    app: AppHandle,
    database: String,
    user: String,
    password: String,
) -> PasswordOutcome {
    let Some(pairing) = read_pairing(&app) else {
        return PasswordOutcome::Error {
            message: "This app isn't paired: use this Mac first.".into(),
        };
    };
    let Some(folder) = app_folder(&app) else {
        return PasswordOutcome::Error {
            message: "The app has no folder of its own.".into(),
        };
    };
    let key = LoginKey {
        host: pairing.bridge.target.host,
        port: pairing.bridge.target.port,
        database,
        user,
    };
    match secrets::save(&folder, &key, &password) {
        Ok(()) => PasswordOutcome::Saved,
        Err(message) => PasswordOutcome::Error { message },
    }
}

/// Mirrored by `discoveredSchema` in `apps/web/src/lib/desktop-bridge.ts`.
#[derive(Clone, Debug, Serialize)]
pub struct Discovered {
    computer: String,
    found: Vec<Found>,
}

fn computer_name() -> String {
    let named = std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned());
    named
        .filter(|name| !name.is_empty())
        .or_else(|| std::env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "This Mac".into())
}

/// The Postgres this Mac seems to reach (`discover.rs`), and the name this computer goes by.
#[tauri::command]
pub async fn discover_databases() -> Discovered {
    Discovered {
        computer: computer_name(),
        found: discover::discover().await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn wire(state: &BridgeState) -> serde_json::Value {
        serde_json::to_value(state).unwrap_or_else(|error| panic!("{state:?}: {error}"))
    }

    #[test]
    fn serializes_the_shape_the_web_app_parses() {
        assert_eq!(
            wire(&BridgeState::Unpaired),
            json!({ "status": "unpaired" })
        );
        assert_eq!(
            wire(&BridgeState::Running {
                name: "Kim's Mac".into(),
                target: "localhost:10001".into(),
                tunnels: 2,
                workspace: "Acme".into(),
            }),
            json!({
                "status": "running",
                "name": "Kim's Mac",
                "target": "localhost:10001",
                "tunnels": 2,
                "workspace": "Acme",
            })
        );
        assert_eq!(
            wire(&BridgeState::Reconnecting {
                message: "offline".into(),
                name: "Kim's Mac".into(),
                target: "localhost:10001".into(),
            }),
            json!({
                "status": "reconnecting",
                "message": "offline",
                "name": "Kim's Mac",
                "target": "localhost:10001",
            })
        );
        assert_eq!(
            wire(&BridgeState::Error {
                message: "revoked".into()
            }),
            json!({ "status": "error", "message": "revoked" })
        );
    }

    #[test]
    fn stopping_ends_every_tunnel_task_and_its_connection() {
        let bridges = Bridges::new();
        let relay = Relay::default();
        let (sender, _receiver) = mpsc::unbounded_channel();
        locked(&relay.tunnels).insert([1; 16], Session::new(sender, Instant::now()));
        let (held, ended) = tokio::sync::oneshot::channel::<()>();
        let (closed_one, closed_ended) = tokio::sync::oneshot::channel::<()>();
        tauri::async_runtime::block_on(async {
            let mut tasks = locked(&relay.tasks);
            // a tunnel still relaying, and one the server closed: out of the map, its task not done
            tasks.spawn(async move {
                let _connection = held;
                std::future::pending::<()>().await;
            });
            tasks.spawn(async move {
                let _connection = closed_one;
                std::future::pending::<()>().await;
            });
        });
        *locked(&bridges.running) = Some(Running {
            pairing: Pairing {
                bridge: PairedBridge {
                    id: "b1".into(),
                    name: "Kim's Mac".into(),
                    target: Target {
                        host: "localhost".into(),
                        port: 10001,
                    },
                },
                token: "deb_secret".into(),
                url: "https://www.dataembed.com".into(),
                workspace: Workspace {
                    name: "Acme".into(),
                    slug: "acme".into(),
                },
            },
            pump: tauri::async_runtime::spawn(std::future::pending::<()>()),
            sweep: tauri::async_runtime::spawn(std::future::pending::<()>()),
            relay: relay.clone(),
        });

        let stopped = bridges.stop_running().map(|stopped| stopped.tunnels);
        assert_eq!(stopped, Some(vec![[1; 16]]));
        assert_eq!(locked(&relay.tunnels).len(), 0);
        let dropped = tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_secs(5), async {
                (ended.await.is_err(), closed_ended.await.is_err())
            })
            .await
        });
        assert_eq!(dropped.ok(), Some((true, true)));
        assert!(bridges.stop_running().is_none());
    }

    #[test]
    fn sweeps_only_the_tunnels_idle_for_ten_minutes() {
        let start = Instant::now();
        let (sender, _receiver) = mpsc::unbounded_channel();
        let mut tunnels = HashMap::new();
        tunnels.insert([1; 16], Session::new(sender.clone(), start));
        tunnels.insert(
            [2; 16],
            Session::new(sender, start + Duration::from_secs(300)),
        );
        assert_eq!(
            idle_tunnels(&tunnels, start + Duration::from_secs(599)),
            Vec::<TunnelId>::new()
        );
        assert_eq!(idle_tunnels(&tunnels, start + IDLE_TUNNEL), vec![[1; 16]]);
        let mut both = idle_tunnels(&tunnels, start + Duration::from_secs(900));
        both.sort_unstable();
        assert_eq!(both, vec![[1; 16], [2; 16]]);
    }

    #[test]
    fn reads_the_claim_the_server_answers() {
        let claimed: Result<Claim, _> = serde_json::from_value(json!({
            "bridge": { "id": "b1", "name": "Kim's Mac", "target": { "host": "localhost", "port": 10001 } },
            "token": "deb_secret",
            "workspace": { "name": "Acme", "slug": "acme" },
        }));
        let claimed = claimed.unwrap_or_else(|error| panic!("{error}"));
        let pairing = Pairing {
            bridge: claimed.bridge,
            token: claimed.token,
            url: "https://www.dataembed.com".into(),
            workspace: claimed.workspace,
        };
        assert_eq!(pairing.target(), "localhost:10001");
        assert_eq!(
            pairing.link(&reqwest::Client::new()).endpoint("poll"),
            "https://www.dataembed.com/api/bridge/poll"
        );
    }
}
