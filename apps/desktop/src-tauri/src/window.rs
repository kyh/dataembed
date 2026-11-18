//! The one window, on the web app's URL: `devUrl` under `tauri dev`, `frontendDist` in a build.

use tauri::utils::config::FrontendDist;
use tauri::webview::{DownloadEvent, NewWindowResponse, PermissionResponse};
use tauri::{AppHandle, Config, Manager, Runtime, Url, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::navigation;

pub const MAIN: &str = "main";

/// The URL `WebviewUrl::default()` resolves to, read the same way Tauri reads it.
fn app_url(config: &Config) -> Option<Url> {
    if tauri::is_dev() {
        config.build.dev_url.clone()
    } else {
        match &config.build.frontend_dist {
            Some(FrontendDist::Url(url)) => Some(url.clone()),
            _ => None,
        }
    }
}

fn open_externally<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("[desktop] could not open {url} in the browser: {error}");
    }
}

/// Built from its entry in tauri.conf.json (`create: false`), since the pin needs closures.
pub fn create_main<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let config = app.config();
    let Some(window) = config
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN)
    else {
        return Err(tauri::Error::WindowNotFound);
    };
    let Some(app_url) = app_url(config) else {
        return Err(tauri::Error::InvalidWebviewUrl(
            "the web app's URL is not set: devUrl, or a URL as frontendDist",
        ));
    };
    let allowed = navigation::allowed_origins(&app_url);
    let opening = app.clone();

    WebviewWindowBuilder::from_config(app, window)?
        // a frame's navigations come here too, so an embed from another origin is refused unless
        // `navigation` names it
        .on_navigation(move |url| navigation::keeps(url, &allowed))
        // `window.open` and `target="_blank"`: never a second window, the browser or the mail app
        // instead. A plugin's frame can't ask: its sandbox leaves out `allow-popups`.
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
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .build()
}

/// Brings the window forward for a menu item that needs the page; false when there is none.
pub fn show_main<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(window) = app.get_webview_window(MAIN) else {
        return false;
    };
    let shown = window
        .unminimize()
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus());
    if let Err(error) = shown {
        eprintln!("[desktop] could not bring the window forward: {error}");
    }
    true
}
