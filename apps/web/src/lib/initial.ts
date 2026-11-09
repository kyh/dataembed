/**
 * A fixed rule, not `Intl.Segmenter`: its answer follows the runtime's ICU data, and Node and an
 * older browser splitting conjuncts differently fails hydration.
 */
const FIRST_CHARACTER =
  /^(?:\p{RI}\p{RI}|\p{Extended_Pictographic}(?:\u{FE0F}|\p{EMod}|\u{200D}\p{Extended_Pictographic}\u{FE0F}?)*|\P{M}\p{M}*)/u;

/**
 * Not `charAt(0)`: a lone surrogate renders as U+FFFD on the server only, failing hydration.
 * Upper-cased only where it stays one character ("ß" would be "SS"); locale-free, so both agree.
 */
export const initialOf = (text: string): string => {
  const first = FIRST_CHARACTER.exec(text.trim())?.[0] ?? "";
  const upper = first.toUpperCase();
  return upper.length === first.length ? upper : first;
};
