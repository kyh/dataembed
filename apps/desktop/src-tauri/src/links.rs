//! The links the app opens (`plugins.deep-link` in tauri.conf.json). `dataembed://acme/objects`
//! opens `/acme/objects` of the web app in the front window, and nothing off its origin. A
//! `postgres://` or `postgresql://` connection string waits here, never in a URL or a log, for a
//! page of the web app to take (`take_connection`): the front window is told with the
//! `connection-link` event, and a page that loads later takes it as it starts, so a link that
//! launched the app still arrives.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime, State, Url, Webview};

use crate::window;

/// The event the web app listens for (`apps/web/src/lib/desktop-bridge.ts`).
const CONNECTION_LINK_EVENT: &str = "connection-link";
const ROUTE_SCHEME: &str = "dataembed";
const CONNECTION_SCHEMES: &[&str] = &["postgres", "postgresql"];
/// Longer than any connection string a person pastes.
const CONNECTION_MAX: usize = 4096;
/// A link nobody took by then is dropped, so it can't fill a form the person opens later.
const CONNECTION_KEPT: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, PartialEq, Eq)]
enum Link {
    Route(String),
    Connection(String),
}

/// What a link asks for, or None for one the app doesn't open.
fn read(url: &Url) -> Option<Link> {
    if CONNECTION_SCHEMES.contains(&url.scheme()) {
        let text = url.as_str();
        return (text.len() <= CONNECTION_MAX).then(|| Link::Connection(text.to_owned()));
    }
    if url.scheme() != ROUTE_SCHEME
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    // `dataembed://acme/objects` parses `acme` as its host, and `dataembed:///acme/objects` as an
    // empty host and the whole path
    let mut path = match url.host_str() {
        Some(host) if !host.is_empty() => format!("/{host}{}", url.path()),
        _ => url.path().to_owned(),
    };
    if let Some(query) = url.query() {
        path.push('?');
        path.push_str(query);
    }
    if let Some(fragment) = url.fragment() {
        path.push('#');
        path.push_str(fragment);
    }
    Some(Link::Route(path))
}

struct Pasted {
    connection: String,
    at: Instant,
}

#[derive(Default)]
pub struct Links {
    pasted: Mutex<Option<Pasted>>,
}

impl Links {
    fn lock(&self) -> MutexGuard<'_, Option<Pasted>> {
        self.pasted.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn keep(&self, connection: String, now: Instant) {
        *self.lock() = Some(Pasted {
            connection,
            at: now,
        });
    }

    /// Once: whoever takes it first has it.
    fn take(&self, now: Instant) -> Option<String> {
        self.lock()
            .take()
            .filter(|pasted| now.saturating_duration_since(pasted.at) <= CONNECTION_KEPT)
            .map(|pasted| pasted.connection)
    }
}

/// Each link the OS hands the app, as it launches or while it runs.
pub fn open<R: Runtime>(app: &AppHandle<R>, urls: &[Url]) {
    for url in urls {
        match read(url) {
            Some(Link::Route(path)) => {
                if let Some(front) = window::bring_forward(app)
                    && !window::open_route(&front, &path)
                {
                    eprintln!("[desktop] ignored a {ROUTE_SCHEME}:// link off the web app");
                }
            }
            Some(Link::Connection(connection)) => {
                app.state::<Links>().keep(connection, Instant::now());
                if let Some(front) = window::bring_forward(app)
                    && let Err(error) = app.emit_to(front.label(), CONNECTION_LINK_EVENT, ())
                {
                    eprintln!("[desktop] could not tell the window of a connection link: {error}");
                }
            }
            // only the scheme: the rest of a link may hold a password
            None => eprintln!("[desktop] ignored a {}: link", url.scheme()),
        }
    }
}

/// The connection string a link brought, once, to a page of the web app's and no other.
#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command's arguments are owned: Tauri builds each one from the request"
)]
pub fn take_connection(webview: Webview, links: State<'_, Links>) -> Option<String> {
    let url = webview.url().ok()?;
    if !window::is_app_page(webview.config(), &url) {
        return None;
    }
    links.take(Instant::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(value: &str) -> Option<Link> {
        read(&Url::parse(value).unwrap_or_else(|error| panic!("{value}: {error}")))
    }

    #[test]
    fn a_dataembed_link_names_a_path_of_the_web_app() {
        assert_eq!(
            link("dataembed://acme/objects/deals?view=1#top"),
            Some(Link::Route("/acme/objects/deals?view=1#top".into()))
        );
        assert_eq!(
            link("dataembed:///acme/settings/ai"),
            Some(Link::Route("/acme/settings/ai".into()))
        );
        assert_eq!(link("dataembed://acme"), Some(Link::Route("/acme".into())));
    }

    #[test]
    fn a_dataembed_link_never_names_another_host() {
        assert_eq!(link("dataembed://example.com:443/"), None);
        assert_eq!(link("dataembed://someone:secret@acme/"), None);
        assert_eq!(link("https://example.com/"), None);
        assert_eq!(link("file:///etc/passwd"), None);
        let app =
            Url::parse("https://www.dataembed.com/").unwrap_or_else(|error| panic!("{error}"));
        for value in ["dataembed:////example.com/", "dataembed:///\\example.com/"] {
            let Some(Link::Route(path)) = link(value) else {
                continue;
            };
            assert_eq!(crate::navigation::route(&app, &path), None, "{value}");
        }
    }

    #[test]
    fn a_connection_link_is_kept_whole() {
        assert_eq!(
            link("postgres://kim:s3cr%40t@db.example.com:5432/crm?sslmode=require"),
            Some(Link::Connection(
                "postgres://kim:s3cr%40t@db.example.com:5432/crm?sslmode=require".into()
            ))
        );
        assert_eq!(
            link("postgresql://localhost/crm"),
            Some(Link::Connection("postgresql://localhost/crm".into()))
        );
        assert_eq!(
            link(&format!(
                "postgres://localhost/{}",
                "a".repeat(CONNECTION_MAX)
            )),
            None
        );
    }

    #[test]
    fn a_connection_is_taken_once_and_not_after_five_minutes() {
        let links = Links::default();
        let at = Instant::now();
        links.keep("postgres://localhost/crm".into(), at);
        assert_eq!(
            links.take(at + Duration::from_secs(60)),
            Some("postgres://localhost/crm".into())
        );
        assert_eq!(links.take(at + Duration::from_secs(61)), None);
        links.keep("postgres://localhost/crm".into(), at);
        assert_eq!(
            links.take(at + CONNECTION_KEPT + Duration::from_secs(1)),
            None
        );
        assert_eq!(links.take(at), None);
    }
}
