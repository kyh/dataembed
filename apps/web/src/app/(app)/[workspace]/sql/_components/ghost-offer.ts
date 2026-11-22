import { PostgreSQL } from "@codemirror/lang-sql";

/** Ghost text as offered: where it stands, the text either side of it then, and what it adds. */
export interface GhostOffer {
  after: string;
  at: number;
  before: string;
  text: string;
}

/**
 * What is left of an offer once the person typed on, or null when what they typed departs from it.
 * A closing bracket the editor put after the caret for them is already there: the offer shows up
 * to it.
 */
export const offerTypedAlong = (offer: GhostOffer, before: string, after: string) => {
  if (!before.startsWith(offer.before) || !after.endsWith(offer.after)) {
    return null;
  }

  const typed = before.slice(offer.before.length);
  const closed = after.slice(0, after.length - offer.after.length);

  if (!offer.text.startsWith(typed)) {
    return null;
  }

  const left = offer.text.slice(typed.length);
  const shown = closed === "" ? left : left.slice(0, Math.max(0, left.indexOf(closed)));

  return shown === "" ? null : shown;
};

const statementEndAfter = (text: string, caret: number) => {
  const cursor = PostgreSQL.language.parser.parse(text).topNode.cursor();

  if (!cursor.firstChild()) {
    return null;
  }

  do {
    if (cursor.name === "Statement" && cursor.to > caret) {
      return text.slice(cursor.from, cursor.to).trimEnd().endsWith(";") ? cursor.to : null;
    }
  } while (cursor.nextSibling());

  return null;
};

const LEADING_LINE_BREAKS = /^[^\S\n]*\n+/u;

/**
 * A reply cut to the statement the caret is in: at its `;`, and at the first blank line. On a
 * blank line, the line breaks it starts with go too.
 */
export const withinStatement = (before: string, reply: string) => {
  const lineBefore = before.slice(before.lastIndexOf("\n") + 1);
  const started = lineBefore.trim() === "" ? reply.replace(LEADING_LINE_BREAKS, "") : reply;
  const blank = started.indexOf("\n\n");
  const paragraph = blank === -1 ? started : started.slice(0, blank);
  const end = statementEndAfter(before + paragraph, before.length);

  return end === null ? paragraph : paragraph.slice(0, end - before.length);
};

const TRAILING_WORD = /\w+$/u;
const LEADING_WORD = /^\w+/u;
const LEADING_SPACE = /^\s/u;

/**
 * Whether the reply would run into the word before the caret: it starts a word the editor knows
 * (a keyword, a table, a column) and the two together aren't one. Asked for at the caret, the
 * model read the text with a space after that word, so a reply starting without one gets one.
 */
export const needsLeadingSpace = (
  before: string,
  reply: string,
  { explicit, isWord }: { explicit: boolean; isWord: (word: string) => boolean },
) => {
  const typed = TRAILING_WORD.exec(before)?.[0];

  if (typed === undefined) {
    return false;
  }

  if (explicit) {
    return !LEADING_SPACE.test(reply);
  }

  const next = LEADING_WORD.exec(reply)?.[0];

  return next !== undefined && (isWord(next) || isWord(typed)) && !isWord(typed + next);
};

/** The text a completion should ask about before the caret: a word ended for an explicit ask. */
export const askedBefore = (before: string, explicit: boolean) =>
  explicit && TRAILING_WORD.test(before) ? `${before} ` : before;

const SPACE_SEPARATED = /\s+/u;

/** The words SQL itself knows in Postgres: its keywords and types, upper-cased. */
export const POSTGRES_WORDS: ReadonlySet<string> = new Set(
  [PostgreSQL.spec.keywords ?? "", PostgreSQL.spec.types ?? "", PostgreSQL.spec.builtin ?? ""]
    .join(" ")
    .split(SPACE_SEPARATED)
    .filter(Boolean)
    .map((word) => word.toUpperCase()),
);

/**
 * What the editor shows for a reply at the caret, or null when nothing is left to show: cut to the
 * statement, a space where it would run into the word before, and never what follows the caret on
 * its line already.
 */
export const ghostOfReply = (
  reply: string,
  {
    after,
    before,
    explicit,
    isWord,
  }: { after: string; before: string; explicit: boolean; isWord: (word: string) => boolean },
) => {
  const cut = withinStatement(before, reply);
  const restOfLine = after.split("\n", 1).at(0) ?? "";

  const text =
    restOfLine !== "" && cut.endsWith(restOfLine) ? cut.slice(0, -restOfLine.length) : cut;

  if (text.trim() === "") {
    return null;
  }

  return needsLeadingSpace(before, text, { explicit, isWord }) ? ` ${text}` : text;
};
