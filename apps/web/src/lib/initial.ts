/** Splits text into what a person sees as characters; absent only on very old browsers. */
const graphemes =
  "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

const firstGrapheme = (text: string): string =>
  graphemes ? (graphemes.segment(text).containing(0)?.segment ?? "") : ([...text][0] ?? "");

/**
 * The first character a person would see in `text`, upper-cased, for an avatar or badge: a whole
 * grapheme (an emoji, a letter with its accents), never half of a surrogate pair. `charAt(0)`
 * would split "🚀" into a lone surrogate, which the server renders as U+FFFD while the browser
 * keeps it, so the page fails to hydrate. `toUpperCase` ignores the locale, so the server and the
 * browser agree.
 */
export const initialOf = (text: string): string => firstGrapheme(text.trim()).toUpperCase();
