/**
 * Names people write that other people read: a workspace's name, a person's name. They show up
 * in places a layout can't contain, such as an email subject, so they are kept to one line and
 * free of invisible tricks:
 * - characters that are invisible or change the text's direction are removed (a soft hyphen, the
 *   bidirectional marks, embeddings, overrides and isolates, word joiners and invisible
 *   operators, a byte order mark, interlinear annotation marks);
 * - every run of whitespace (line and paragraph separators included), control characters and
 *   zero-width spaces becomes one space;
 * - the result is in Unicode normalization form C, and trimmed.
 *
 * The zero-width joiner and non-joiner, variation selectors and tag characters stay: scripts
 * such as Persian, Sinhala and Devanagari spell words with them, and emoji sequences (👩‍💻, flags)
 * are built from them. A name made of nothing else (or of marks and blank letters such as the
 * Hangul fillers) renders blank, though: `hasVisibleText` tells, and such a name is refused.
 */
import { truncate } from "../text";

/** Longest workspace name, in UTF-16 code units (what a text input's `maxLength` counts). */
export const WORKSPACE_NAME_MAX_LENGTH = 60;
/** Longest person name we store or show. */
export const PERSON_NAME_MAX_LENGTH = 80;

/** Invisible or direction-changing format characters: removed, leaving no space. */
const INVISIBLE =
  /[\u00AD\u061C\u180E\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB]/gu;
/** Whitespace (U+2028 and U+2029 included), control characters and the zero-width space. */
const LINE_BREAKING = /[\s\p{Cc}\u200B]+/gu;

/**
 * `text` on one line, without invisible characters, in NFC (see the module comment): invisible
 * format characters are removed, then each run of whitespace, control characters or zero-width
 * spaces is one space.
 */
export const collapseDisplayText = (text: string) =>
  text.replaceAll(INVISIBLE, "").replaceAll(LINE_BREAKING, " ").normalize("NFC").trim();

/**
 * `text` on one line (see `collapseDisplayText`), cut to at most `max` code units with "…" when
 * longer (`truncate`: between characters as a reader sees them).
 */
export const displayName = (text: string, max: number) => truncate(collapseDisplayText(text), max);

/**
 * What renders as nothing on its own: default-ignorable characters (joiners, variation selectors,
 * tag characters, the combining grapheme joiner and the like), combining marks with nothing to
 * sit on, whitespace, and the letters that render blank (the Hangul fillers, the braille blank).
 */
const INVISIBLE_ON_ITS_OWN =
  /[\p{Default_Ignorable_Code_Point}\p{M}\s\u115F\u1160\u2800\u3164\uFFA0]/gu;

/**
 * Whether `text` has at least one character a reader sees ("Acme\u200D" does; "\u200D",
 * "\uFE0F" or a run of tag characters doesn't).
 */
export const hasVisibleText = (text: string) =>
  text.replaceAll(INVISIBLE_ON_ITS_OWN, "").length > 0;

/**
 * Why a workspace name, already collapsed as it is stored (`collapseDisplayText`), can't be
 * saved, or null when it can: a name with nothing a reader sees (only joiners, say:
 * `hasVisibleText`) is as empty as no name, and one longer than `WORKSPACE_NAME_MAX_LENGTH` is
 * too long. The workspace forms and the service decide by it.
 */
export const workspaceNameProblem = (collapsed: string): "empty" | "too-long" | null => {
  if (!hasVisibleText(collapsed)) {
    return "empty";
  }
  return collapsed.length > WORKSPACE_NAME_MAX_LENGTH ? "too-long" : null;
};

/**
 * Characters nobody sees or types wherever they sit: default-ignorable ones (joiners, variation
 * selectors, tag characters) and the letters that render blank. Unlike `INVISIBLE_ON_ITS_OWN`,
 * combining marks and spaces stay: next to other text they show.
 */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\u115F\u1160\u2800\u3164\uFFA0]/gu;

/**
 * A name as a reader sees it: on one line (`collapseDisplayText`), without the characters nobody
 * sees or types (what a reader can type back from the page).
 */
const asSeen = (text: string) => collapseDisplayText(text).replaceAll(UNSEEN, "");

/**
 * Whether `typed` confirms deleting the workspace named `name`: the same text as shown, on one
 * line (`collapseDisplayText`), characters nobody sees aside (a name stored with a joiner is
 * confirmed by typing what it shows). Never an empty match. The delete dialog and
 * `workspace.delete` both decide by it.
 */
export const confirmsWorkspaceName = (typed: string, name: string) => {
  const seen = asSeen(typed);
  return seen.length > 0 && seen === asSeen(name);
};

/**
 * What makes two names one name, for names people must tell apart (an object's, a data source's,
 * a field's): the name as a reader sees it (`asSeen`), in compatibility form (NFKC: a full-width
 * "Ｎｏｔｅｓ" is "Notes") and case-folded ("NOTES", "Notes" and "notes" are one name, "STRASSE"
 * and "Straße" too).
 */
export const nameKey = (name: string) =>
  asSeen(name).normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC");

/**
 * The part of an email address before its last "@": a person's name to show when theirs has no
 * visible text.
 */
export const emailLocalPart = (email: string) => {
  const at = email.lastIndexOf("@");
  return at === -1 ? email : email.slice(0, at);
};
