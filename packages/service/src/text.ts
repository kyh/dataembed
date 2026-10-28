/** Cutting text to a length for messages, logs and titles. */

/** `text` cut to at most `max` characters, ending in "…" when it was cut. */
export const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** `text` on one line (every run of whitespace a single space), cut to `max` characters. */
export const oneLine = (text: string, max: number) =>
  truncate(text.replaceAll(/\s+/gu, " ").trim(), max);

/** The first line of `text`, cut to `max` characters. */
export const firstLine = (text: string, max: number) => {
  const [line = ""] = text.trim().split("\n");
  return truncate(line, max);
};
