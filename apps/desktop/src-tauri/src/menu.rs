//! Tauri's default macOS menu, plus Settings… (⌘,) and Bridge…, which the web app routes as
//! `menu-action` events, New Window (⌘N) in File, and Check for Updates… once the updater is
//! configured.

use tauri::menu::{Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::updater::{self, UpdateState, Updates};
use crate::window;

/// The event the web app listens for (`apps/web/src/lib/desktop-bridge.ts`).
const MENU_ACTION_EVENT: &str = "menu-action";
const OPEN_SETTINGS: &str = "open-settings";
const OPEN_BRIDGES: &str = "open-bridges";
const CHECK_FOR_UPDATES: &str = "check-for-updates";
const NEW_WINDOW: &str = "new-window";

/// Windows and Linux draw a menu as a bar across the web app, so there the window has none.
pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if cfg!(target_os = "macos") {
        app.set_menu(build(app)?)?;
    }
    Ok(())
}

fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    // the first menu is the app's, opening with About: its own verbs follow it
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.first() {
        let settings =
            MenuItem::with_id(app, OPEN_SETTINGS, "Settings…", true, Some("CmdOrCtrl+,"))?;
        let bridges = MenuItem::with_id(app, OPEN_BRIDGES, "Bridge…", true, None::<&str>)?;
        app_menu.insert_items(
            &[&PredefinedMenuItem::separator(app)?, &settings, &bridges],
            1,
        )?;
        if app.state::<Updates>().enabled() {
            let check = MenuItem::with_id(
                app,
                CHECK_FOR_UPDATES,
                "Check for Updates…",
                true,
                None::<&str>,
            )?;
            app_menu.insert(&check, 1)?;
        }
    }
    let file = menu.items()?.into_iter().find_map(|item| match item {
        MenuItemKind::Submenu(submenu) if submenu.text().is_ok_and(|text| text == "File") => {
            Some(submenu)
        }
        _ => None,
    });
    if let Some(file) = file {
        let new_window =
            MenuItem::with_id(app, NEW_WINDOW, "New Window", true, Some("CmdOrCtrl+N"))?;
        file.insert_items(&[&new_window, &PredefinedMenuItem::separator(app)?], 0)?;
    }
    Ok(menu)
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: &MenuEvent) {
    match event.id().as_ref() {
        action @ (OPEN_SETTINGS | OPEN_BRIDGES) => {
            if let Some(window) = window::bring_forward(app)
                && let Err(error) = app.emit_to(window.label(), MENU_ACTION_EVENT, action)
            {
                eprintln!("[desktop] could not send {action} to the window: {error}");
            }
        }
        NEW_WINDOW => {
            if let Err(error) = window::open_other(app) {
                eprintln!("[desktop] could not open a new window: {error}");
            }
        }
        CHECK_FOR_UPDATES => {
            tauri::async_runtime::spawn(check_for_updates(app.clone()));
        }
        _ => {}
    }
}

/// Answered in an alert, which needs no page of ours: the window may be on GitHub's sign-in, or
/// blank while offline. An update found or in hand shows in the page instead, as at launch.
async fn check_for_updates<R: Runtime>(app: AppHandle<R>) {
    let (title, message, kind) = match updater::check(&app).await {
        Ok(UpdateState::Idle) => {
            let package = app.package_info();
            let newest = format!(
                "{} {} is the newest version.",
                package.name, package.version
            );
            ("You're up to date", newest, MessageDialogKind::Info)
        }
        Ok(state) => {
            // the person may have closed what the page showed of it
            updater::announce(&app, &state);
            return;
        }
        Err(error) => (
            "Couldn't check for updates",
            error.to_string(),
            MessageDialogKind::Error,
        ),
    };
    let alert = app.dialog().message(message).title(title).kind(kind);
    // a sheet on the window, brought forward so it isn't left on a minimized one
    match window::bring_forward(&app) {
        Some(window) => alert.parent(&window).show(|_| {}),
        None => alert.show(|_| {}),
    }
}
