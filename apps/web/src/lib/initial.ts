/**
 * What counts as the first character, by a fixed rule rather than `Intl.Segmenter`, whose
 * answer follows the runtime's ICU data (Node and an older browser split some scripts'
 * conjuncts differently, and the page then fails to hydrate). In order: a flag (two regional
 * indicators); an emoji with its presentation selector, skin tone and zero-width-joined parts;
 * else one character with the marks that follow it (accents, a virama).
 */
const FIRST_CHARACTER =
  /^(?:\p{RI}\p{RI}|\p{Extended_Pictographic}(?:\u{FE0F}|\p{EMod}|\u{200D}\p{Extended_Pictographic}\u{FE0F}?)*|\P{M}\p{M}*)/u;

/**
 * The first character a person would see in `text`, for an avatar or badge: an emoji or a letter
 * with its accents kept whole, never half of a surrogate pair. `charAt(0)` would split "🚀" into
 * a lone surrogate, which the server renders as U+FFFD while the browser keeps it, so the page
 * fails to hydrate. Upper-cased only where that keeps it one character ("ß" would become "SS");
 * `toUpperCase` ignores the locale, so the server and the browser agree.
 */
export const initialOf = (text: string): string => {
  const first = FIRST_CHARACTER.exec(text.trim())?.[0] ?? "";
  const upper = first.toUpperCase();
  return upper.length === first.length ? upper : first;
};
