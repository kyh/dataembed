//! The windows, each on the web app's URL: `devUrl` under `tauri dev`, `frontendDist` in a build.
//! The first is `main`, built from its entry in tauri.conf.json; File → New Window (⌘N) builds
//! another from the same entry, labelled `window-2`, `window-3`… with the lowest number free, so a
//! window opened again comes back where the last one of its label was (`tauri-plugin-window-state`
//! keeps size and position by label). Each keeps its own route, and every one gets the same pin.

use tauri::utils::config::{FrontendDist, WindowConfig};
use tauri::webview::{DownloadEvent, NewWindowResponse, PermissionResponse};
use tauri::{
    AppHandle, Config, LogicalPosition, Manager, Runtime, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

use crate::navigation;

pub const MAIN: &str = "main";
/// Matched by `window-*` in `capabilities/web-app.json`, which grants these the bridge too.
const OTHER_PREFIX: &str = "window-";
/// How far a new window sits from the one it opened from, so it doesn't cover it exactly.
const CASCADE: f64 = 28.0;

/// The URL `WebviewUrl::default()` resolves to, read the same way Tauri reads it.
pub fn app_url(config: &Config) -> Option<Url> {
    if tauri::is_dev() {
        config.build.dev_url.clone()
    } else {
        match &config.build.frontend_dist {
            Some(FrontendDist::Url(url)) => Some(url.clone()),
            _ => None,
        }
    }
}

fn require_app_url(config: &Config) -> tauri::Result<Url> {
    app_url(config).ok_or(tauri::Error::InvalidWebviewUrl(
        "the web app's URL is not set: devUrl, or a URL as frontendDist",
    ))
}

/// Whether `url` is a page of the web app's, which alone holds the bridge.
pub fn is_app_page(config: &Config, url: &Url) -> bool {
    app_url(config).is_some_and(|app| app.origin() == url.origin())
}

fn open_externally<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("[desktop] could not open {url} in the browser: {error}");
    }
}

fn main_entry(config: &Config) -> tauri::Result<&WindowConfig> {
    config
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN)
        .ok_or(tauri::Error::WindowNotFound)
}

/// What every window may load, open and download, whichever label it has.
fn build<R: Runtime>(
    app: &AppHandle<R>,
    entry: &WindowConfig,
    position: Option<LogicalPosition<f64>>,
) -> tauri::Result<WebviewWindow<R>> {
    let app_url = require_app_url(app.config())?;
    let allowed = navigation::allowed_origins(&app_url);
    let opening = app.clone();

    let mut builder = WebviewWindowBuilder::from_config(app, entry)?
        // a frame's navigations come here too, so an embed from another origin is refused unless
        // `navigation` names it
        .on_navigation(move |url| navigation::keeps(url, &allowed))
        // `window.open` and `target="_blank"`: never a window of the page's making, the browser or
        // the mail app instead. A plugin's frame can't ask: its sandbox leaves out `allow-popups`.
        .on_new_window(move |url, _features| {
            if navigation::opens_externally(&url) {
                open_externally(&opening, &url);
            }
            NewWindowResponse::Deny
        })
        // wry cancels every download unless a handler is set. Kept to wry's destination, as in
        // Safari: the Downloads folder, numbered rather than overwriting a file of the same name.
        .on_download(move |_, event| match event {
            DownloadEvent::Requested { url, .. } => navigation::may_download(&url, &app_url),
            DownloadEvent::Finished {
                url,
                success: false,
                ..
            } => {
                eprintln!("[desktop] the download of {url} failed");
                true
            }
            _ => true,
        })
        // Tauri's handler takes every drag for its own event, which nothing here reads, so text or
        // a file dropped on the page would never reach it
        .disable_drag_drop_handler()
        // the web app uses no camera or microphone, and WebKit grants a page either unless told not to
        .on_permission_request(|_, _| PermissionResponse::Deny);
    if let Some(position) = position {
        builder = builder.position(position.x, position.y);
    }
    builder.build()
}

/// Built from its entry in tauri.conf.json (`create: false`), since the pin needs closures.
pub fn create_main<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    build(app, main_entry(app.config())?, None)
}

/// The lowest `window-N` no open window has, from 2: `main` is the first.
fn next_label<'a>(open: impl IntoIterator<Item = &'a str>) -> String {
    let taken: Vec<&str> = open.into_iter().collect();
    // n windows hold at most n of the labels from 2 to n + 2, so one of those is free
    (2..=taken.len() + 2)
        .map(|number| format!("{OTHER_PREFIX}{number}"))
        .find(|label| !taken.contains(&label.as_str()))
        .unwrap_or_else(|| format!("{OTHER_PREFIX}{}", taken.len() + 2))
}

/// Down and to the right of `from`, in logical pixels.
fn cascade(from: &WebviewWindow<impl Runtime>) -> Option<LogicalPosition<f64>> {
    let scale = from.scale_factor().ok()?;
    let at = from.outer_position().ok()?.to_logical::<f64>(scale);
    Some(LogicalPosition::new(at.x + CASCADE, at.y + CASCADE))
}

/// File → New Window: on the page the front window shows, when it is one of the web app's, so the
/// person carries on from there in two places; otherwise where `main` opens.
pub fn open_other<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let config = app.config();
    let from = front(app);
    let windows = app.webview_windows();
    let mut entry = main_entry(config)?.clone();
    entry.label = next_label(windows.keys().map(String::as_str));
    if let Some(url) = from
        .as_ref()
        .and_then(|window| window.url().ok())
        .filter(|url| is_app_page(config, url))
    {
        entry.url = WebviewUrl::External(url);
    }
    let window = build(app, &entry, from.as_ref().and_then(cascade))?;
    show(&window);
    Ok(window)
}

/// The window a menu item or a link is for: the focused one, else `main`, else any.
pub fn front<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    let windows = app.webview_windows();
    if let Some(focused) = windows
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
    {
        return Some(focused.clone());
    }
    windows.get(MAIN).cloned().or_else(|| {
        let mut labels: Vec<&String> = windows.keys().collect();
        labels.sort();
        labels
            .first()
            .and_then(|label| windows.get(*label))
            .cloned()
    })
}

/// Whether the person is looking at the app: one of its windows has the focus.
pub fn in_focus<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.webview_windows()
        .values()
        .any(|window| window.is_focused().unwrap_or(false))
}

pub fn show<R: Runtime>(window: &WebviewWindow<R>) {
    let shown = window
        .unminimize()
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus());
    if let Err(error) = shown {
        eprintln!("[desktop] could not bring the window forward: {error}");
    }
}

/// Brings a window forward for a menu item or a link that needs the page, opening `main` again
/// when none is left.
pub fn bring_forward<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    let window = front(app).or_else(|| match create_main(app) {
        Ok(window) => Some(window),
        Err(error) => {
            eprintln!("[desktop] could not open a window: {error}");
            None
        }
    })?;
    show(&window);
    Some(window)
}

/// Opens `path` of the web app in `window`, brought forward; false when `path` isn't one of its.
pub fn open_route<R: Runtime>(window: &WebviewWindow<R>, path: &str) -> bool {
    let Some(target) =
        app_url(window.config()).and_then(|app_url| navigation::route(&app_url, path))
    else {
        return false;
    };
    show(window);
    if let Err(error) = window.navigate(target) {
        eprintln!("[desktop] could not open the page: {error}");
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_window_takes_the_lowest_label_free() {
        assert_eq!(next_label(["main"]), "window-2");
        assert_eq!(next_label(["main", "window-2"]), "window-3");
        assert_eq!(next_label(["main", "window-3"]), "window-2");
        assert_eq!(next_label([]), "window-2");
        assert_eq!(next_label(["window-2", "window-4", "main"]), "window-3");
    }
}
