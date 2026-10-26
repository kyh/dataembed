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
 * are built from them.
 */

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
  text.replace(INVISIBLE, "").replace(LINE_BREAKING, " ").normalize("NFC").trim();

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `text` on one line (see `collapseDisplayText`), cut to at most `max` code units with "…" when
 * longer. Cuts between characters as a reader sees them (never inside an emoji sequence or a
 * letter with its marks and joiners).
 */
export const displayName = (text: string, max: number) => {
  const collapsed = collapseDisplayText(text);
  if (collapsed.length <= max) {
    return collapsed;
  }
  let kept = "";
  for (const { segment } of graphemes.segment(collapsed)) {
    if (kept.length + segment.length > max - 1) {
      break;
    }
    kept += segment;
  }
  return `${kept.trimEnd()}…`;
};
