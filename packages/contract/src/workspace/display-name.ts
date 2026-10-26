/**
 * Names people write that other people read: a workspace's name, a person's name. They show up
 * in places a layout can't contain, such as an email subject, so they are kept to one line: every
 * run of whitespace, control and format characters (newlines, tabs, U+2028/2029, zero-width
 * characters) becomes one space.
 */

/** Longest workspace name, in UTF-16 code units (what a text input's `maxLength` counts). */
export const WORKSPACE_NAME_MAX_LENGTH = 60;
/** Longest person name we store or show. */
export const PERSON_NAME_MAX_LENGTH = 80;

const LINE_BREAKING = /[\s\p{Cc}\p{Cf}]+/gu;

/** `text` on one line: each run of whitespace, control or format characters is one space. */
export const collapseDisplayText = (text: string) => text.replace(LINE_BREAKING, " ").trim();

/**
 * `text` on one line (see `collapseDisplayText`), cut to at most `max` code units with "…" when
 * longer. Never splits a surrogate pair.
 */
export const displayName = (text: string, max: number) => {
  const collapsed = collapseDisplayText(text);
  if (collapsed.length <= max) {
    return collapsed;
  }
  let kept = "";
  for (const character of collapsed) {
    if (kept.length + character.length > max - 1) {
      break;
    }
    kept += character;
  }
  return `${kept.trimEnd()}…`;
};
