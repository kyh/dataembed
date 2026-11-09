const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `max` in UTF-16 code units, what a `maxLength` counts. Cuts between characters as a reader sees
 * them, never inside an emoji sequence or a letter with its marks and joiners.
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

export const oneLine = (text: string, max: number) =>
  truncate(text.replaceAll(/\s+/gu, " ").trim(), max);

export const firstLine = (text: string, max: number) => {
  const [line = ""] = text.trim().split("\n");
  return truncate(line, max);
};

export const pluralNoun = (count: number, noun: string) => (count === 1 ? noun : `${noun}s`);

export const pluralize = (count: number, noun: string) => `${count} ${pluralNoun(count, noun)}`;

export const listSome = (items: readonly string[], max: number) =>
  `${items.slice(0, max).join(", ")}${items.length > max ? `, and ${items.length - max} more` : ""}`;

const countFormatter = new Intl.NumberFormat("en-US");

/** Pinned to en-US so the server and the browser render the same text. */
export const formatCount = (count: number): string => countFormatter.format(count);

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

export const humanize = (name: string) => {
  const words = name
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ")
    .replaceAll(/[\s_/-]+/gu, " ")
    .trim()
    .toLowerCase();
  return words === "" ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};
