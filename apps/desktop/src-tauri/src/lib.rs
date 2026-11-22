//! The Dataembed desktop shell: windows on the web app, the macOS menu, the update flow the web
//! app drives through four commands, the bridge it pairs through three, the notifications it asks
//! for, and the links (`dataembed://`, `postgres://`) the OS hands the app.

mod bridge;
mod copy;
mod discover;
mod frames;
mod links;
mod menu;
mod navigation;
mod notify;
mod pg;
mod protocol;
mod secrets;
mod sessions;
mod updater;
mod window;

use tauri::RunEvent;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_window_state::StateFlags;

pub fn run() {
    let context = tauri::generate_context!();
    // `plugins.updater` in tauri.conf.json turns updates on; until then there is no feed to read,
    // and under `tauri dev` there is no bundle to replace
    let updates = context.config().plugins.0.contains_key("updater") && !tauri::is_dev();

    let mut builder = tauri::Builder::default()
        // first, so a second launch (Windows and Linux hand it a link as an argument) reaches this
        // one, and the link with it, through the deep-link plugin
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::bring_forward(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        // size and place, by label: never whether a window is shown, which is the shell's to say
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::FULLSCREEN,
                )
                .build(),
        )
        // only Rust opens links (window.rs): the plugin's own script would catch a `_blank`
        // click and ask for a command the page is not granted, so the link would do nothing
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        );
    if updates {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let built = builder
        .manage(updater::Updates::new(updates))
        .manage(bridge::Bridges::new())
        .manage(notify::Notices::default())
        .manage(links::Links::default())
        .invoke_handler(tauri::generate_handler![
            updater::check_for_updates,
            updater::update_state,
            updater::download_update,
            updater::install_update,
            bridge::bridge_state,
            bridge::pair_bridge,
            bridge::unpair_bridge,
            bridge::save_bridge_password,
            bridge::discover_databases,
            notify::notify,
            links::take_connection,
        ])
        .on_menu_event(|app, event| menu::on_event(app, &event))
        .setup(move |app| {
            menu::install(app.handle())?;
            window::create_main(app.handle())?;
            bridge::resume(app.handle());
            let handle = app.handle().clone();
            app.notification()
                .on_action(move |performed| notify::on_action(&handle, performed))?;
            // a bundle registers its schemes as it installs; an AppImage, and `tauri dev`, only
            // as it runs
            #[cfg(any(windows, target_os = "linux"))]
            if let Err(error) = app.deep_link().register_all() {
                eprintln!("[desktop] could not register the app's links: {error}");
            }
            let handle = app.handle().clone();
            app.deep_link()
                .on_open_url(move |event| links::open(&handle, &event.urls()));
            // the link that launched the app, on Windows and Linux (macOS sends it as an event)
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                links::open(app.handle(), &urls);
            }
            if updates {
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    // nobody asked, so a failure (offline, say) is nobody's to read
                    if let Err(error) = updater::check(&app).await {
                        eprintln!("[desktop] the launch check for updates failed: {error}");
                    }
                });
            }
            Ok(())
        })
        .build(context);

    match built {
        Ok(app) => app.run(|app, event| {
            if let RunEvent::Exit = event {
                bridge::stop(app);
            }
        }),
        Err(error) => {
            eprintln!("[desktop] Dataembed failed to start: {error}");
            std::process::exit(1);
        }
    }
}
