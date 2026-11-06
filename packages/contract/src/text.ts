/**
 * Text as people and models read it, the same on the server and in the browser: cut to a length
 * for messages, logs and titles, counted nouns ("3 records"), lists cut short ("a, b, and 3
 * more"), counts ("1,204"), and ids as words.
 */

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `text` cut to at most `max` characters (UTF-16 code units, what a `maxLength` counts), ending in
 * "…" when it was cut. Cuts between characters as a reader sees them (never inside an emoji
 * sequence or a letter with its marks and joiners), and drops the spaces the cut leaves before
 * the "…".
 */
export const truncate = (text: string, max: number) => {
  if (text.length <= max) {
    return text;
  }
  let kept = "";
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > max - 1) {
      break;
    }
    kept += segment;
  }
  return `${kept.trimEnd()}…`;
};

/** `text` on one line (every run of whitespace a single space), cut to `max` characters. */
export const oneLine = (text: string, max: number) =>
  truncate(text.replaceAll(/\s+/gu, " ").trim(), max);

/** The first line of `text`, cut to `max` characters. */
export const firstLine = (text: string, max: number) => {
  const [line = ""] = text.trim().split("\n");
  return truncate(line, max);
};

/** `noun` for a count of one, with an "s" for any other count: "record", "records". */
export const pluralNoun = (count: number, noun: string) => (count === 1 ? noun : `${noun}s`);

/** A count with its noun (`pluralNoun`): "1 cell", "3 rows", "0 records". */
export const pluralize = (count: number, noun: string) => `${count} ${pluralNoun(count, noun)}`;

/** For messages: the first `max` items, then how many more there are ("a, b, and 3 more"). */
export const listSome = (items: readonly string[], max: number) =>
  `${items.slice(0, max).join(", ")}${items.length > max ? `, and ${items.length - max} more` : ""}`;

const countFormatter = new Intl.NumberFormat("en-US");

/**
 * A count with thousands separators ("1,204"), pinned to en-US so the server and the browser
 * render the same text.
 */
export const formatCount = (count: number): string => countFormatter.format(count);

/**
 * A list's total as its header shows it: "1,204" when exact, "~1,204" when estimated (no
 * filter), "10,000+" when a filter's count stopped at its cap; null when there is no total (the
 * count ran out of time).
 */
export const countLabel = (
  total: { count: number; exact: boolean } | null,
  filtered: boolean,
): string | null => {
  if (!total) {
    return null;
  }
  if (total.exact) {
    return formatCount(total.count);
  }
  return filtered ? `${formatCount(total.count)}+` : `~${formatCount(total.count)}`;
};

/**
 * An id as words, in sentence case: "maxResults", "max_results", "find-records", "skills/load"
 * and "deal notes" become "Max results", "Max results", "Find records", "Skills load" and "Deal
 * notes". A name with no words in it ("", "--") comes back as it is.
 */
export const humanize = (name: string) => {
  const words = name
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ")
    .replaceAll(/[\s_/-]+/gu, " ")
    .trim()
    .toLowerCase();
  return words === "" ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};
