// Names people read also show where a layout can't contain them (an email subject), so they are
// kept to one line and free of invisible or direction-changing tricks. Joiners, variation
// selectors and tag characters stay: Persian, Sinhala and Devanagari spell words with them, and
// emoji sequences are built from them.
import { truncate } from "../text";

/** In UTF-16 code units: what a text input's `maxLength` counts. */
export const WORKSPACE_NAME_MAX_LENGTH = 60;
export const PERSON_NAME_MAX_LENGTH = 80;

/** Soft hyphen, bidi marks, embeddings, overrides and isolates, word joiners, byte order mark. */
const INVISIBLE =
  /[\u00AD\u061C\u180E\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB]/gu;
const LINE_BREAKING = /[\s\p{Cc}\u200B]+/gu;

export const collapseDisplayText = (text: string) =>
  text.replaceAll(INVISIBLE, "").replaceAll(LINE_BREAKING, " ").normalize("NFC").trim();

export const displayName = (text: string, max: number) => truncate(collapseDisplayText(text), max);

/** The explicit code points are letters that render blank: Hangul fillers, the braille blank. */
const INVISIBLE_ON_ITS_OWN =
  /[\p{Default_Ignorable_Code_Point}\p{M}\s\u115F\u1160\u2800\u3164\uFFA0]/gu;

export const hasVisibleText = (text: string) =>
  text.replaceAll(INVISIBLE_ON_ITS_OWN, "").length > 0;

export type WorkspaceNameProblem = "empty" | "too-long";

/** Takes the name as stored (`collapseDisplayText`); the input schema and the forms decide by it. */
export const workspaceNameProblem = (collapsed: string): WorkspaceNameProblem | null => {
  if (!hasVisibleText(collapsed)) {
    return "empty";
  }
  return collapsed.length > WORKSPACE_NAME_MAX_LENGTH ? "too-long" : null;
};

/** Unlike `INVISIBLE_ON_ITS_OWN`, combining marks and spaces stay: next to other text they show. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\u115F\u1160\u2800\u3164\uFFA0]/gu;

/** What a reader can type back from the page. */
export const asSeen = (text: string) => collapseDisplayText(text).replaceAll(UNSEEN, "");

/** A name stored with a joiner is confirmed by typing what it shows. */
export const confirmsWorkspaceName = (typed: string, name: string) => {
  const seen = asSeen(typed);
  return seen.length > 0 && seen === asSeen(name);
};

/** Upper then lower folds case fully ("Straße" and "STRASSE" are one name); NFKC folds width. */
export const nameKey = (name: string) =>
  asSeen(name).normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC");

export const emailLocalPart = (email: string) => {
  const at = email.lastIndexOf("@");
  return at === -1 ? email : email.slice(0, at);
};
