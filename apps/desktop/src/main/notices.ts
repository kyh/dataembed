import { NOTICE_LIMITS } from "@repo/contract/bridge/desktop-shell";
import type { DesktopNotifyOutcome } from "@repo/contract/bridge/desktop-shell-schema";
import { codePointsOf } from "@repo/contract/code-points";

const BURST = 5;
const BURST_MS = 60_000;
const TAG_KEPT_MS = 25 * 60 * 60 * 1000;
const TAGS_MAX = 1000;

export const refused = (message: string) =>
  ({ message, status: "refused" }) satisfies DesktopNotifyOutcome;

const plain = (text: string, max: number) =>
  text.trim() !== "" &&
  text.length <= max * 2 &&
  codePointsOf(text).length <= max &&
  !/[\p{Cc}--\n]/v.test(text);

/** Null when a notice's text is plain and in the shell's limits, else why not. */
export const checkNotice = (notice: { body: string; tag: string; title: string }) => {
  if (!plain(notice.title, NOTICE_LIMITS.title)) {
    return refused(`The title must be 1 to ${NOTICE_LIMITS.title} characters of text.`);
  }

  if (!plain(notice.body, NOTICE_LIMITS.body)) {
    return refused(`The body must be 1 to ${NOTICE_LIMITS.body} characters of text.`);
  }

  return plain(notice.tag, NOTICE_LIMITS.tag)
    ? null
    : refused(`The tag must be 1 to ${NOTICE_LIMITS.tag} characters of text.`);
};

/**
 * Five notices a minute, and each tag once for 25 hours: every window on a workspace asks for the
 * same one, and a page that loops asks for many.
 */
export const createNoticeGate = () => {
  const shown: number[] = [];
  const tags: { at: number; tag: string }[] = [];

  return (tag: string, now: number) => {
    while (tags.length > TAGS_MAX || (tags[0] !== undefined && now - tags[0].at > TAG_KEPT_MS)) {
      tags.shift();
    }

    while (shown[0] !== undefined && now - shown[0] >= BURST_MS) {
      shown.shift();
    }

    if (tags.some((known) => known.tag === tag)) {
      return { status: "duplicate" } satisfies DesktopNotifyOutcome;
    }

    tags.push({ at: now, tag });

    if (shown.length >= BURST) {
      return { status: "throttled" } satisfies DesktopNotifyOutcome;
    }

    shown.push(now);

    return null;
  };
};
