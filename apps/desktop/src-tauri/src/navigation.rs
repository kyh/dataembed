//! What the window may show. The web app's own pages load in it, and so do the OAuth providers
//! sign-in navigates to. Anything else reaches the system browser only as a new-window request.
//! The web view asks about a frame's navigations too, without saying whose they are, so opening a
//! refused one there would let a workspace plugin's frame send the person anywhere unasked.

use tauri::Url;

/// OAuth navigates inside the window, so the session cookie lands in the app's own store. Keep
/// these aligned with `socialProviders` in `packages/service/src/auth/auth.ts`.
const OAUTH_ORIGINS: &[&str] = &["https://github.com"];

/// Ours, answering only with a redirect to www. better-auth's base URL can be the apex (Vercel's
/// production domain), and GitHub's callback must pass through it to reach the page.
const REDIRECT_ORIGINS: &[&str] = &["https://dataembed.com"];

/// What a new-window request may hand to the system: web pages and mail, never a file or another
/// app's scheme.
const EXTERNAL_SCHEMES: &[&str] = &["http", "https", "mailto"];

/// The origins the window keeps: the web app's, the OAuth providers' and the apex that redirects to
/// it. Only the web app's is granted the bridge (`capabilities/web-app.json`).
pub fn allowed_origins(app_url: &Url) -> Vec<String> {
    let mut allowed = vec![app_url.origin().ascii_serialization()];
    allowed.extend(
        OAUTH_ORIGINS
            .iter()
            .chain(REDIRECT_ORIGINS)
            .map(|origin| (*origin).to_owned()),
    );
    allowed
}

/// Compared by origin, never by prefix: `http://localhost:3000` prefixes `http://localhost:30001`.
pub fn keeps(target: &Url, allowed: &[String]) -> bool {
    let origin = target.origin();
    // an opaque origin (a non-web scheme) serializes as "null", which no allowed origin is
    (origin.is_tuple() && allowed.contains(&origin.ascii_serialization()))
        || is_written_by_page(target)
}

/// A document the page wrote itself, with nothing to load: a workspace plugin's frame is a
/// `srcdoc` one.
fn is_written_by_page(target: &Url) -> bool {
    target.scheme() == "about" && matches!(target.path(), "blank" | "srcdoc")
}

pub fn opens_externally(target: &Url) -> bool {
    EXTERNAL_SCHEMES.contains(&target.scheme())
}

/// Longer than any route the web app makes, so a page that asks for more is up to something else.
const ROUTE_MAX: usize = 2048;

/// `path` on the web app's origin, for a window to open: a notification's, or a `dataembed://`
/// link's. Only an absolute path passes, never `//host` (another origin) or a backslash the web view
/// may read as a slash, and the result must keep the app's origin.
pub fn route(app_url: &Url, path: &str) -> Option<Url> {
    let plain = path.len() <= ROUTE_MAX
        && path.starts_with('/')
        && !path.starts_with("//")
        && !path.contains('\\')
        && !path
            .chars()
            .any(|each| each.is_control() || each.is_whitespace());
    if !plain {
        return None;
    }
    let target = app_url.join(path).ok()?;
    (target.origin() == app_url.origin()).then_some(target)
}

/// What the web app serves or makes itself, its exports among them: a `blob:` URL carries the
/// origin that made it, so one from a plugin's frame (an opaque origin) never matches.
pub fn may_download(target: &Url, app_url: &Url) -> bool {
    let origin = target.origin();
    origin.is_tuple() && origin == app_url.origin()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap_or_else(|error| panic!("{value}: {error}"))
    }

    fn pin(app: &str) -> Vec<String> {
        allowed_origins(&url(app))
    }

    #[test]
    fn keeps_the_app_origin_on_any_path() {
        let allowed = pin("https://www.dataembed.com/");
        assert!(keeps(
            &url("https://www.dataembed.com/acme/objects/deals?view=1"),
            &allowed
        ));
    }

    #[test]
    fn compares_origins_not_prefixes() {
        let allowed = pin("http://localhost:3000/");
        assert!(!keeps(&url("http://localhost:30001/"), &allowed));
        assert!(!keeps(&url("https://localhost:3000/"), &allowed));
        let allowed = pin("https://www.dataembed.com/");
        assert!(!keeps(&url("https://app.dataembed.com/"), &allowed));
        assert!(!keeps(
            &url("https://www.dataembed.com.example.com/"),
            &allowed
        ));
    }

    #[test]
    fn lets_the_apex_redirect_through_to_www() {
        let allowed = pin("https://www.dataembed.com/");
        assert!(keeps(
            &url("https://dataembed.com/api/auth/callback/github?code=1"),
            &allowed
        ));
        assert!(!keeps(&url("http://dataembed.com/"), &allowed));
    }

    #[test]
    fn keeps_the_oauth_providers() {
        let allowed = pin("https://www.dataembed.com/");
        assert!(keeps(
            &url("https://github.com/login/oauth/authorize"),
            &allowed
        ));
        assert!(!keeps(&url("https://gist.github.com/"), &allowed));
    }

    #[test]
    fn keeps_documents_the_page_wrote() {
        let allowed = pin("https://www.dataembed.com/");
        assert!(keeps(&url("about:srcdoc"), &allowed));
        assert!(keeps(&url("about:blank"), &allowed));
        assert!(!keeps(&url("about:config"), &allowed));
    }

    #[test]
    fn refuses_every_other_navigation_in_place() {
        let allowed = pin("https://www.dataembed.com/");
        for other in [
            "https://example.com/",
            "mailto:someone@example.com",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "blob:null/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11",
        ] {
            assert!(!keeps(&url(other), &allowed), "{other}");
        }
    }

    #[test]
    fn opens_web_pages_and_mail_in_the_system() {
        assert!(opens_externally(&url("https://example.com/")));
        assert!(opens_externally(&url("http://example.com/")));
        assert!(opens_externally(&url("mailto:someone@example.com")));
        assert!(!opens_externally(&url("file:///Applications/")));
        assert!(!opens_externally(&url("javascript:alert(1)")));
        assert!(!opens_externally(&url("x-apple.systempreferences:")));
    }

    #[test]
    fn routes_stay_on_the_app_origin() {
        let app = url("https://www.dataembed.com/");
        assert_eq!(
            route(&app, "/acme/settings/ai?tab=1#approvals").map(String::from),
            Some("https://www.dataembed.com/acme/settings/ai?tab=1#approvals".to_owned())
        );
        for refused in [
            "",
            "acme",
            "//example.com/",
            "/\\example.com/",
            "https://example.com/",
            "javascript:alert(1)",
            "/acme\nx",
            "/acme objects",
        ] {
            assert_eq!(route(&app, refused), None, "{refused:?}");
        }
        assert_eq!(route(&app, &format!("/{}", "a".repeat(ROUTE_MAX))), None);
    }

    #[test]
    fn downloads_only_what_the_app_makes() {
        let app = url("https://www.dataembed.com/");
        assert!(may_download(
            &url("blob:https://www.dataembed.com/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11"),
            &app
        ));
        assert!(may_download(
            &url("https://www.dataembed.com/export.csv"),
            &app
        ));
        assert!(!may_download(
            &url("blob:null/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11"),
            &app
        ));
        assert!(!may_download(
            &url("blob:https://example.com/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11"),
            &app
        ));
        assert!(!may_download(&url("data:text/csv,a,b"), &app));
        assert!(!may_download(&url("https://github.com/x.zip"), &app));
    }
}
