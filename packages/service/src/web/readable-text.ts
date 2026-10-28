/**
 * HTML → readable text for models: the page's title and its main content as plain text, one
 * block per line. Scripts, styles, embedded media and page chrome (navigation, footers, forms)
 * are dropped; when the page marks up its content with `<article>` or `<main>`, only that is
 * kept. Regex-based on purpose — pages are untrusted and often malformed, and nothing here
 * needs a DOM.
 */

/** Below this many characters an `<article>`/`<main>` is treated as noise, not the content. */
const MIN_CONTENT_CHARS = 300;

/**
 * What removes each element, in order: the element with its content, then any lone tag of it left
 * (void, self-closed or unclosed). Built once: a page runs them all.
 */
const removalPatterns = (names: readonly string[]) =>
  names.flatMap((name) => [
    new RegExp(String.raw`<${name}\b[^>]*>[\s\S]*?</${name}\s*>`, "giu"),
    new RegExp(String.raw`<${name}\b[^>]*/?>`, "giu"),
  ]);

/** The contents of each such element (group 1). */
const contentPattern = (name: string) =>
  new RegExp(String.raw`<${name}\b[^>]*>([\s\S]*?)</${name}\s*>`, "giu");

const CHROME_ELEMENTS = ["nav", "footer", "aside", "form", "button", "select", "dialog"];
const NON_CONTENT = removalPatterns([
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "iframe",
  "canvas",
  "object",
  "head",
  "title",
]);
const CHROME = removalPatterns(CHROME_ELEMENTS);
/** Outside an `<article>` or `<main>`, the page's header is chrome too. */
const PAGE_CHROME = removalPatterns([...CHROME_ELEMENTS, "header"]);
const ARTICLE = contentPattern("article");
const MAIN = contentPattern("main");
const BLOCK_TAGS =
  /<\/?(?:address|article|blockquote|br|dd|div|dl|dt|figcaption|figure|h[1-6]|header|hr|li|main|ol|p|pre|section|table|tr|ul)\b[^>]*>/giu;
const CELL_TAGS = /<\/?t[dh]\b[^>]*>/giu;
const ANY_TAG = /<[^>]*>/gu;
const COMMENT = /<!--[\s\S]*?-->/gu;
const TITLE = /<title\b[^>]*>(?<title>[\s\S]*?)<\/title>/iu;
const OG_TITLE =
  /<meta\b[^>]*property\s*=\s*["']og:title["'][^>]*content\s*=\s*["'](?<title>[^"']*)["']/iu;
/** Positional groups (the replacer reads them in order): decimal, hex, name. */
const ENTITY = /&(?:#(?<decimal>\d{1,7})|#[xX](?<hex>[\da-fA-F]{1,6})|(?<name>[a-zA-Z]{2,8}));/gu;
const HORIZONTAL_SPACE = /[^\S\n]+/gu;

const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["bull", "•"],
  ["copy", "©"],
  ["euro", "€"],
  ["gt", ">"],
  ["hellip", "…"],
  ["laquo", "«"],
  ["ldquo", "“"],
  ["lsquo", "‘"],
  ["lt", "<"],
  ["mdash", "—"],
  ["middot", "·"],
  ["nbsp", " "],
  ["ndash", "–"],
  ["pound", "£"],
  ["quot", '"'],
  ["raquo", "»"],
  ["rdquo", "”"],
  ["reg", "®"],
  ["rsquo", "’"],
  ["shy", ""],
  ["trade", "™"],
  ["yen", "¥"],
]);

const MAX_CODE_POINT = 0x10_ff_ff;

const fromCodePoint = (codePoint: number, fallback: string) =>
  Number.isInteger(codePoint) &&
  codePoint > 0 &&
  codePoint <= MAX_CODE_POINT &&
  (codePoint < 0xd8_00 || codePoint > 0xdf_ff)
    ? String.fromCodePoint(codePoint)
    : fallback;

/** Decodes numeric entities and the common named ones; unknown entities stay as written. */
const decodeEntities = (text: string) =>
  text.replaceAll(
    ENTITY,
    (match, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (decimal) {
        return fromCodePoint(Number(decimal), match);
      }
      if (hex) {
        return fromCodePoint(Number.parseInt(hex, 16), match);
      }
      return (name && NAMED_ENTITIES.get(name.toLowerCase())) ?? match;
    },
  );

const removeElements = (html: string, patterns: readonly RegExp[]) => {
  let current = html;
  for (const pattern of patterns) {
    current = current.replaceAll(pattern, " ");
  }
  return current;
};

const contentsOf = (html: string, pattern: RegExp) =>
  [...html.matchAll(pattern)].map((match) => match[1] ?? "");

/** Collapses whitespace inside lines and drops empty lines. */
export const normalizeText = (text: string) =>
  text
    .replaceAll("\r", "")
    .split("\n")
    .map((line) => line.replaceAll(HORIZONTAL_SPACE, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

/** Markup → text: block boundaries become line breaks, every other tag a space. */
const markupToText = (html: string) =>
  normalizeText(
    decodeEntities(
      html.replaceAll(BLOCK_TAGS, "\n").replaceAll(CELL_TAGS, " ").replaceAll(ANY_TAG, " "),
    ),
  );

/** The page's main content: its articles, else its `<main>`, else the whole body. */
const mainContent = (html: string) => {
  const articles = contentsOf(html, ARTICLE)
    .map((article) => markupToText(removeElements(article, CHROME)))
    .filter((text) => text.length > 0);
  const articleText = articles.join("\n");
  if (articleText.length >= MIN_CONTENT_CHARS) {
    return articleText;
  }
  const [main] = contentsOf(html, MAIN);
  if (main !== undefined) {
    const mainText = markupToText(removeElements(main, CHROME));
    if (mainText.length >= MIN_CONTENT_CHARS) {
      return mainText;
    }
  }
  return markupToText(removeElements(html, PAGE_CHROME));
};

const titleOf = (html: string) => {
  const raw = TITLE.exec(html)?.groups?.title ?? OG_TITLE.exec(html)?.groups?.title ?? "";
  const title = normalizeText(decodeEntities(raw.replaceAll(ANY_TAG, " "))).replaceAll("\n", " ");
  return title.length > 0 ? title : null;
};

/** Cuts `text` to at most `maxChars`, at a word boundary when one is near the end. */
export const truncateAtWord = (text: string, maxChars: number) => {
  if (text.length <= maxChars) {
    return text;
  }
  const cut = text.slice(0, maxChars);
  const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"));
  return (boundary > maxChars * 0.8 ? cut.slice(0, boundary) : cut).trimEnd();
};

interface ReadableText {
  text: string;
  title: string | null;
}

/** Title and readable text of an HTML document. */
export const readableTextOfHtml = (html: string): ReadableText => {
  const withoutComments = html.replaceAll(COMMENT, " ");
  const title = titleOf(withoutComments);
  const text = mainContent(removeElements(withoutComments, NON_CONTENT));
  return { text, title };
};
