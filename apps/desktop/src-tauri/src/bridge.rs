//! The bridge in the Mac app: the same relay as `pnpm bridge run`, while the app is open. The page
//! pairs it with a code (`pair_bridge`), the shell claims the code from the origin its window shows,
//! keeps the credential in a file only this user reads, and relays every connection the server
//! opens to the host and port the pairing names, and nowhere else. The page reads what it is doing
//! through `bridge_state` and the `bridge-state` event (`apps/web/src/lib/desktop-bridge.ts`). As
//! the CLI does, it closes a connection idle for ten minutes, and tells the server as the app quits.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs;
use std::io::Write as _;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::net::tcp::OwnedWriteHalf;
use tokio::sync::{Notify, mpsc};
use tokio::task::JoinSet;

use crate::frames::{self, Frame, FrameKind, FrameOrder, FrameReader, TunnelId};

/// The event the web app listens for (`apps/web/src/lib/desktop-bridge.ts`).
const BRIDGE_STATE_EVENT: &str = "bridge-state";
/// Above the server's hold of a poll (`BRIDGE_POLL_HOLD_MS`).
const POLL_TIMEOUT: Duration = Duration::from_secs(45);
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_BACKOFF_SECS: u64 = 30;
const READ_BUFFER: usize = 64 * 1024;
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

    fn endpoint(&self, path: &str) -> String {
        format!("{}/api/bridge/{path}", self.url)
    }
}

enum Incoming {
    Data(Vec<u8>),
    Close,
}

struct Tunnel {
    order: FrameOrder,
    sender: mpsc::UnboundedSender<Incoming>,
    last_active: Instant,
    /// Told by the sweep: the tunnel stops reading and closes.
    idle: Arc<Notify>,
}

impl Tunnel {
    fn new(sender: mpsc::UnboundedSender<Incoming>, now: Instant) -> Self {
        Self {
            order: FrameOrder::default(),
            sender,
            last_active: now,
            idle: Arc::new(Notify::new()),
        }
    }
}

type Tunnels = Arc<Mutex<HashMap<TunnelId, Tunnel>>>;

/// The tunnels nothing crossed for `IDLE_TUNNEL` by `now`.
fn idle_tunnels(tunnels: &HashMap<TunnelId, Tunnel>, now: Instant) -> Vec<TunnelId> {
    tunnels
        .iter()
        .filter(|(_, tunnel)| now.saturating_duration_since(tunnel.last_active) >= IDLE_TUNNEL)
        .map(|(id, _)| *id)
        .collect()
}

fn touch(tunnels: &Tunnels, tunnel: &TunnelId) {
    if let Some(entry) = locked(tunnels).get_mut(tunnel) {
        entry.last_active = Instant::now();
    }
}

/// Every tunnel's task, each holding its connection to the database, so stopping ends them all:
/// a tunnel the server closed leaves the map before its task ends.
type Tasks = Arc<Mutex<JoinSet<()>>>;

#[derive(Clone, Default)]
struct Relay {
    tunnels: Tunnels,
    tasks: Tasks,
}

/// Aborts a task when its owner ends, aborted or not.
struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// A pairing relaying: its poll loop, the sweep of its idle tunnels, and the tunnels themselves.
struct Running {
    pairing: Pairing,
    pump: JoinHandle<()>,
    sweep: JoinHandle<()>,
    relay: Relay,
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

    /// Stops relaying, every tunnel's connection to the database with it (unpairing, pairing again,
    /// quitting), answering what was relaying so its caller can tell the server.
    fn stop_running(&self) -> Option<(Pairing, Vec<TunnelId>)> {
        let running = locked(&self.running).take()?;
        running.pump.abort();
        running.sweep.abort();
        locked(&running.relay.tasks).abort_all();
        let open = locked(&running.relay.tunnels)
            .drain()
            .map(|(id, _)| id)
            .collect();
        Some((running.pairing, open))
    }
}

fn publish<R: Runtime>(app: &AppHandle<R>, state: BridgeState) -> BridgeState {
    *locked(&app.state::<Bridges>().state) = state.clone();
    if let Err(error) = app.emit(BRIDGE_STATE_EVENT, &state) {
        eprintln!("[desktop] could not send the bridge state: {error}");
    }
    state
}

fn pairing_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("bridge.json"))
}

fn read_pairing<R: Runtime>(app: &AppHandle<R>) -> Option<Pairing> {
    let text = fs::read_to_string(pairing_file(app)?).ok()?;
    serde_json::from_str(&text).ok()
}

/// Readable by this user alone: the credential relays a database.
fn write_pairing<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing) -> Result<(), String> {
    let file =
        pairing_file(app).ok_or("The app has no folder of its own to keep the pairing in.")?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string_pretty(pairing).map_err(|error| error.to_string())?;
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut opened = options.open(&file).map_err(|error| error.to_string())?;
    opened
        .write_all(text.as_bytes())
        .map_err(|error| error.to_string())
}

fn hex(tunnel: &TunnelId) -> String {
    tunnel.iter().fold(String::new(), |mut text, byte| {
        let _ = write!(text, "{byte:02x}");
        text
    })
}

async fn post(client: &reqwest::Client, pairing: &Pairing, frames: &[Frame]) -> Result<(), String> {
    client
        .post(pairing.endpoint("frames"))
        .bearer_auth(&pairing.token)
        .header("content-type", "application/octet-stream")
        .body(frames::encode(frames))
        .timeout(CALL_TIMEOUT)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// The first address `target` resolves to here, once every one passes `address_problem`.
async fn connect(target: &Target) -> Result<TcpStream, (String, String)> {
    let addresses: Vec<SocketAddr> = tokio::net::lookup_host((target.host.as_str(), target.port))
        .await
        .map_err(|error| ("ENOTFOUND".to_owned(), error.to_string()))?
        .collect();
    if let Some(problem) = addresses
        .iter()
        .find_map(|address| frames::address_problem(address.ip()))
    {
        return Err(("BLOCKED".to_owned(), problem));
    }
    let first = addresses.first().ok_or_else(|| {
        (
            "ENOTFOUND".to_owned(),
            format!("{} resolves to no address.", target.host),
        )
    })?;
    TcpStream::connect(first).await.map_err(|error| {
        let code = match error.kind() {
            std::io::ErrorKind::ConnectionRefused => "ECONNREFUSED",
            std::io::ErrorKind::TimedOut => "ETIMEDOUT",
            _ => "EHOSTUNREACH",
        };
        (code.to_owned(), error.to_string())
    })
}

async fn write_incoming(
    mut write: OwnedWriteHalf,
    mut receiver: mpsc::UnboundedReceiver<Incoming>,
    closed_by_server: Arc<AtomicBool>,
) {
    while let Some(incoming) = receiver.recv().await {
        match incoming {
            Incoming::Data(bytes) => {
                if write.write_all(&bytes).await.is_err() {
                    break;
                }
            }
            Incoming::Close => {
                closed_by_server.store(true, Ordering::SeqCst);
                // the database closes its side in turn; there is no more to write
                if write.shutdown().await.is_err() {
                    break;
                }
                break;
            }
        }
    }
}

async fn run_tunnel<R: Runtime>(
    app: AppHandle<R>,
    pairing: Pairing,
    tunnels: Tunnels,
    tunnel: TunnelId,
    receiver: mpsc::UnboundedReceiver<Incoming>,
    idle: Arc<Notify>,
) {
    let client = app.state::<Bridges>().client.clone();
    let stream = match connect(&pairing.bridge.target).await {
        Ok(stream) => stream,
        Err((code, message)) => {
            eprintln!("[desktop] bridge refused {}: {message}", hex(&tunnel));
            let _ = post(
                &client,
                &pairing,
                &[Frame::close(tunnel, 0, Some((&code, &message)))],
            )
            .await;
            locked(&tunnels).remove(&tunnel);
            return;
        }
    };
    let closed_by_server = Arc::new(AtomicBool::new(false));
    let (mut read, write) = stream.into_split();
    let writer = AbortOnDrop(tokio::spawn(write_incoming(
        write,
        receiver,
        Arc::clone(&closed_by_server),
    )));
    let mut seq: u32 = 1;
    let mut buffer = vec![0; READ_BUFFER];
    if post(&client, &pairing, &[Frame::open(tunnel, 0)])
        .await
        .is_ok()
    {
        loop {
            let outcome = tokio::select! {
                outcome = read.read(&mut buffer) => outcome,
                () = idle.notified() => {
                    eprintln!("[desktop] bridge closed {}: idle for 10 minutes", hex(&tunnel));
                    break;
                }
            };
            touch(&tunnels, &tunnel);
            match outcome {
                Ok(0) => break,
                Ok(read_bytes) => {
                    let data = frames::data_frames(tunnel, seq, &buffer[..read_bytes]);
                    seq = seq.wrapping_add(u32::try_from(data.len()).unwrap_or(1));
                    if post(&client, &pairing, &data).await.is_err() {
                        break;
                    }
                }
                Err(error) => {
                    let _ = post(
                        &client,
                        &pairing,
                        &[Frame::close(
                            tunnel,
                            seq,
                            Some(("ECONNRESET", &error.to_string())),
                        )],
                    )
                    .await;
                    seq = seq.wrapping_add(1);
                    break;
                }
            }
        }
    }
    if !closed_by_server.load(Ordering::SeqCst) {
        let _ = post(&client, &pairing, &[Frame::close(tunnel, seq, None)]).await;
    }
    drop(writer);
    locked(&tunnels).remove(&tunnel);
}

/// Each frame to its tunnel, in order; a tunnel the server opens starts relaying to the target.
fn route<R: Runtime>(app: &AppHandle<R>, pairing: &Pairing, relay: &Relay, frame: Frame) {
    let mut open = locked(&relay.tunnels);
    let tunnel = frame.tunnel;
    if !open.contains_key(&tunnel) {
        if frame.kind != FrameKind::Open || frame.seq != 0 {
            if frame.kind != FrameKind::Close {
                let client = app.state::<Bridges>().client.clone();
                let pairing = pairing.clone();
                tauri::async_runtime::spawn(async move {
                    let lost = Frame::abort(tunnel, "LOST", "The bridge restarted.");
                    let _ = post(&client, &pairing, &[lost]).await;
                });
            }
            return;
        }
        let (sender, receiver) = mpsc::unbounded_channel();
        let entry = Tunnel::new(sender, Instant::now());
        let idle = Arc::clone(&entry.idle);
        open.insert(tunnel, entry);
        let mut tasks = locked(&relay.tasks);
        while tasks.try_join_next().is_some() {}
        tasks.spawn(run_tunnel(
            app.clone(),
            pairing.clone(),
            Arc::clone(&relay.tunnels),
            tunnel,
            receiver,
            idle,
        ));
    }
    let Some(entry) = open.get_mut(&tunnel) else {
        return;
    };
    entry.last_active = Instant::now();
    let Ok(ready) = entry.order.accept(frame) else {
        let _ = entry.sender.send(Incoming::Close);
        open.remove(&tunnel);
        return;
    };
    for each in ready {
        let delivered = match each.kind {
            FrameKind::Open => Ok(()),
            FrameKind::Data => entry.sender.send(Incoming::Data(each.payload)),
            FrameKind::Close => entry.sender.send(Incoming::Close),
        };
        if delivered.is_err() || each.kind == FrameKind::Close {
            open.remove(&tunnel);
            return;
        }
    }
}

enum PollEnd {
    /// The credential no longer works: pairing again is the way back.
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

async fn poll_once<R: Runtime>(
    app: &AppHandle<R>,
    pairing: &Pairing,
    relay: &Relay,
) -> Result<(), PollEnd> {
    let client = app.state::<Bridges>().client.clone();
    let mut response = client
        .post(pairing.endpoint("poll"))
        .bearer_auth(&pairing.token)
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

async fn sweep(tunnels: Tunnels) {
    loop {
        tokio::time::sleep(SWEEP_EVERY).await;
        let open = locked(&tunnels);
        for tunnel in idle_tunnels(&open, Instant::now()) {
            if let Some(entry) = open.get(&tunnel) {
                entry.idle.notify_one();
            }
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

fn start<R: Runtime>(app: &AppHandle<R>, pairing: Pairing) {
    let bridges = app.state::<Bridges>();
    bridges.stop_running();
    publish(app, running(&pairing, 0));
    let relay = Relay::default();
    let pump = tauri::async_runtime::spawn(pump(app.clone(), pairing.clone(), relay.clone()));
    let sweep = tauri::async_runtime::spawn(sweep(Arc::clone(&relay.tunnels)));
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
    let Some((pairing, open)) = bridges.stop_running() else {
        return;
    };
    let client = bridges.client.clone();
    let told = tauri::async_runtime::block_on(tokio::time::timeout(STOP_TIMEOUT, async {
        if !open.is_empty() {
            let stopped: Vec<Frame> = open
                .iter()
                .map(|tunnel| Frame::abort(*tunnel, "STOPPED", "The bridge stopped."))
                .collect();
            let _ = post(&client, &pairing, &stopped).await;
        }
        client
            .post(pairing.endpoint("stop"))
            .bearer_auth(&pairing.token)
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
        .json(&serde_json::json!({ "code": code }))
        .timeout(CALL_TIMEOUT)
        .send()
        .await
        .map_err(|error| error.to_string())?;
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
    app.state::<Bridges>().stop_running();
    if let Some(pairing) = read_pairing(&app) {
        let _ = app
            .state::<Bridges>()
            .client
            .post(pairing.endpoint("unpair"))
            .bearer_auth(&pairing.token)
            .timeout(CALL_TIMEOUT)
            .send()
            .await;
    }
    if let Some(file) = pairing_file(&app) {
        let _ = fs::remove_file(file);
    }
    publish(&app, BridgeState::Unpaired)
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
        locked(&relay.tunnels).insert([1; 16], Tunnel::new(sender, Instant::now()));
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

        let stopped = bridges.stop_running().map(|(_, open)| open);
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
        tunnels.insert([1; 16], Tunnel::new(sender.clone(), start));
        tunnels.insert(
            [2; 16],
            Tunnel::new(sender, start + Duration::from_secs(300)),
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
            pairing.endpoint("poll"),
            "https://www.dataembed.com/api/bridge/poll"
        );
    }
}
