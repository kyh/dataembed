//! Native notifications the web app asks for (`notify`): an approval waiting for an admin, an
//! automation run that ended. The page decides what is worth one and whether the person turned
//! them off; the shell shows one only while no window of the app has the focus, at most
//! `BURST` a minute, and each `tag` once, since every window on the workspace asks for the same.
//! Clicking one brings its window forward on the page it names. The OS has the last word: a person
//! who turned the app's notifications off in System Settings sees none.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, Webview};
use tauri_plugin_notification::{ActionPerformed, NotificationExt};

use crate::window;

const TITLE_MAX: usize = 120;
const BODY_MAX: usize = 400;
const TAG_MAX: usize = 200;
const BURST: usize = 5;
const BURST_WINDOW: Duration = Duration::from_secs(60);
/// Longer than an approval waits (24 hours), so one is never shown twice.
const TAG_KEPT: Duration = Duration::from_secs(25 * 60 * 60);
const TAGS_MAX: usize = 1000;
/// The notifications a click can still open.
const OPENS_MAX: usize = 100;
/// What the notification plugin calls a click on the notification itself.
const TAP: &str = "tap";

/// Mirrored by `noticeSchema` in `apps/web/src/lib/desktop-bridge.ts`.
#[derive(Clone, Debug, Deserialize)]
pub struct Notice {
    title: String,
    body: String,
    /// A path of the web app's, opened in the asking window on a click.
    path: String,
    /// The same thing told again (by another window, or a reload) has the same tag.
    tag: String,
}

/// Mirrored by `notifyOutcomeSchema` in `apps/web/src/lib/desktop-bridge.ts`, which parses it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum NotifyOutcome {
    Shown,
    /// The person is looking at the app, so the page shows it instead.
    InFocus,
    Duplicate,
    Throttled,
    Refused {
        message: String,
    },
}

fn refused(message: &str) -> NotifyOutcome {
    NotifyOutcome::Refused {
        message: message.to_owned(),
    }
}

fn plain(text: &str, max: usize) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= max
        && !text.chars().any(|each| each.is_control() && each != '\n')
}

/// What a notice must be to be shown, before the gate counts it.
fn check(notice: &Notice) -> Result<(), NotifyOutcome> {
    if !plain(&notice.title, TITLE_MAX) {
        return Err(refused("The title must be 1 to 120 characters of text."));
    }
    if !plain(&notice.body, BODY_MAX) {
        return Err(refused("The body must be 1 to 400 characters of text."));
    }
    if !plain(&notice.tag, TAG_MAX) {
        return Err(refused("The tag must be 1 to 200 characters of text."));
    }
    Ok(())
}

#[derive(Default)]
struct Gate {
    shown: VecDeque<Instant>,
    tags: VecDeque<(String, Instant)>,
}

impl Gate {
    /// Remembers `tag` whether or not it is shown, so one throttled doesn't come back later.
    fn admit(&mut self, tag: &str, now: Instant) -> Result<(), NotifyOutcome> {
        while self
            .tags
            .front()
            .is_some_and(|(_, at)| now.saturating_duration_since(*at) > TAG_KEPT)
            || self.tags.len() > TAGS_MAX
        {
            self.tags.pop_front();
        }
        while self
            .shown
            .front()
            .is_some_and(|at| now.saturating_duration_since(*at) >= BURST_WINDOW)
        {
            self.shown.pop_front();
        }
        if self.tags.iter().any(|(known, _)| known == tag) {
            return Err(NotifyOutcome::Duplicate);
        }
        self.tags.push_back((tag.to_owned(), now));
        if self.shown.len() >= BURST {
            return Err(NotifyOutcome::Throttled);
        }
        self.shown.push_back(now);
        Ok(())
    }
}

/// Where a click on a shown notification goes: its window, on its path.
struct Open {
    id: i32,
    window: String,
    path: String,
}

#[derive(Default)]
pub struct Notices {
    gate: Mutex<Gate>,
    next_id: AtomicI32,
    opens: Mutex<VecDeque<Open>>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Notices {
    /// Counts `tag` against the gate; when it passes, the id to show it by, with where a click
    /// on it goes.
    fn admit(
        &self,
        tag: &str,
        window: String,
        path: String,
        now: Instant,
    ) -> Result<i32, NotifyOutcome> {
        locked(&self.gate).admit(tag, now)?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let mut opens = locked(&self.opens);
        if opens.len() >= OPENS_MAX {
            opens.pop_front();
        }
        opens.push_back(Open { id, window, path });
        Ok(id)
    }

    fn take(&self, id: i32) -> Option<Open> {
        let mut opens = locked(&self.opens);
        let index = opens.iter().position(|open| open.id == id)?;
        opens.remove(index)
    }
}

/// A click on a notification: its window forward (another, when that one closed) on its page.
pub fn on_action<R: Runtime>(app: &AppHandle<R>, performed: &ActionPerformed) {
    if performed.action_id() != TAP {
        return;
    }
    let Some(open) = performed
        .notification()
        .and_then(|notification| app.state::<Notices>().take(notification.id()))
    else {
        window::bring_forward(app);
        return;
    };
    let target = app
        .get_webview_window(&open.window)
        .or_else(|| window::bring_forward(app));
    if let Some(target) = target {
        window::open_route(&target, &open.path);
    }
}

fn show<R: Runtime>(app: &AppHandle<R>, webview: &Webview<R>, notice: Notice) -> NotifyOutcome {
    let Ok(url) = webview.url() else {
        return refused("The page asking isn't one of the web app's.");
    };
    if !window::is_app_page(app.config(), &url) {
        return refused("The page asking isn't one of the web app's.");
    }
    if let Err(outcome) = check(&notice) {
        return outcome;
    }
    let Some(app_url) = window::app_url(app.config()) else {
        return refused("The app has no web app to open.");
    };
    if crate::navigation::route(&app_url, &notice.path).is_none() {
        return refused("The path must be one of the web app's.");
    }
    if window::in_focus(app) {
        return NotifyOutcome::InFocus;
    }
    let id = match app.state::<Notices>().admit(
        &notice.tag,
        webview.window().label().to_owned(),
        notice.path,
        Instant::now(),
    ) {
        Ok(id) => id,
        Err(outcome) => return outcome,
    };
    match app
        .notification()
        .builder()
        .id(id)
        .title(notice.title)
        .body(notice.body)
        .show()
    {
        Ok(()) => NotifyOutcome::Shown,
        Err(error) => NotifyOutcome::Refused {
            message: error.to_string(),
        },
    }
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command's arguments are owned: Tauri builds each one from the request"
)]
pub fn notify(app: AppHandle, webview: Webview, notice: Notice) -> NotifyOutcome {
    show(&app, &webview, notice)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn notice(title: &str, body: &str, tag: &str) -> Notice {
        Notice {
            title: title.into(),
            body: body.into(),
            path: "/acme/settings/ai".into(),
            tag: tag.into(),
        }
    }

    #[test]
    fn reads_the_notice_the_web_app_sends() {
        let sent: Result<Notice, _> = serde_json::from_value(json!({
            "title": "Approval waiting",
            "body": "Claude asks to delete 3 deals",
            "path": "/acme/settings/ai#approvals",
            "tag": "approval:1",
            "sentAt": "a field a newer page adds",
        }));
        let sent = sent.unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(sent.path, "/acme/settings/ai#approvals");
        assert!(check(&sent).is_ok());
    }

    #[test]
    fn serializes_the_outcome_the_web_app_parses() {
        let wire = |outcome: &NotifyOutcome| {
            serde_json::to_value(outcome).unwrap_or_else(|error| panic!("{error}"))
        };
        assert_eq!(wire(&NotifyOutcome::Shown), json!({ "status": "shown" }));
        assert_eq!(
            wire(&NotifyOutcome::InFocus),
            json!({ "status": "in-focus" })
        );
        assert_eq!(
            wire(&NotifyOutcome::Refused {
                message: "no".into()
            }),
            json!({ "status": "refused", "message": "no" })
        );
    }

    #[test]
    fn refuses_what_isnt_plain_text_of_its_length() {
        assert!(check(&notice("", "body", "tag")).is_err());
        assert!(check(&notice("   ", "body", "tag")).is_err());
        assert!(check(&notice(&"t".repeat(TITLE_MAX + 1), "body", "tag")).is_err());
        assert!(check(&notice("title", &"b".repeat(BODY_MAX + 1), "tag")).is_err());
        assert!(check(&notice("title", "body", "")).is_err());
        assert!(check(&notice("ti\u{7}tle", "body", "tag")).is_err());
        assert!(check(&notice("title", "two\nlines", "tag")).is_ok());
        assert!(check(&notice(&"é".repeat(TITLE_MAX), "body", "tag")).is_ok());
    }

    #[test]
    fn shows_each_tag_once() {
        let mut gate = Gate::default();
        let now = Instant::now();
        assert_eq!(gate.admit("approval:1", now), Ok(()));
        assert_eq!(
            gate.admit("approval:1", now + Duration::from_secs(3600)),
            Err(NotifyOutcome::Duplicate)
        );
        assert_eq!(
            gate.admit("approval:1", now + TAG_KEPT + BURST_WINDOW),
            Ok(())
        );
    }

    #[test]
    fn shows_at_most_a_burst_a_minute() {
        let mut gate = Gate::default();
        let now = Instant::now();
        for index in 0..BURST {
            assert_eq!(gate.admit(&format!("job:{index}"), now), Ok(()));
        }
        assert_eq!(gate.admit("job:late", now), Err(NotifyOutcome::Throttled));
        assert_eq!(
            gate.admit("job:late", now + BURST_WINDOW),
            Err(NotifyOutcome::Duplicate)
        );
        assert_eq!(gate.admit("job:next", now + BURST_WINDOW), Ok(()));
    }

    #[test]
    fn a_click_opens_its_notification_once() {
        let notices = Notices::default();
        let start = Instant::now();
        for index in 0..=u32::try_from(OPENS_MAX).unwrap_or(u32::MAX) {
            let admitted = notices.admit(
                &format!("job:{index}"),
                "main".into(),
                format!("/acme/{index}"),
                start + BURST_WINDOW * index,
            );
            assert_eq!(admitted, Ok(i32::try_from(index).unwrap_or(-1)));
        }
        assert!(notices.take(0).is_none());
        assert_eq!(
            notices.take(7).map(|open| open.path),
            Some("/acme/7".into())
        );
        assert!(notices.take(7).is_none());
    }
}
