import { PostgreSQL } from "@codemirror/lang-sql";

type SyntaxNode = ReturnType<typeof PostgreSQL.language.parser.parse>["topNode"];

const STATEMENT_CLASSES = ["read", "write", "schema", "transaction"] as const;

/**
 * What a statement may change, least first: `read` changes nothing, `write` changes rows,
 * `schema` changes the schema or anything else a role may do (`DO`, `CALL`, `COPY`, `VACUUM`).
 * `transaction` is transaction control, which the console never sends: a run is its transaction.
 */
export type StatementClass = (typeof STATEMENT_CLASSES)[number];

/** A statement as the console treats it: how far it reaches, the verb the confirm names, and whether it asks first. */
export interface StatementKind {
  class: StatementClass;
  /** Changes or removes what is there (UPDATE, DROP, CREATE OR REPLACE…), unlike INSERT or CREATE. */
  confirm: boolean;
  verb: string;
}

type Token =
  | { kind: "other"; text: string }
  | { kind: "parens"; words: readonly string[] }
  | { kind: "word"; word: string };

const WORD_NODES: ReadonlySet<string> = new Set(["Builtin", "Identifier", "Keyword", "Type"]);

const READ_VERBS: ReadonlySet<string> = new Set([
  "reset",
  "select",
  "set",
  "show",
  "table",
  "values",
]);

const WRITE_VERBS: ReadonlySet<string> = new Set(["delete", "insert", "lock", "merge", "update"]);

const DML_VERBS: ReadonlySet<string> = new Set(["delete", "insert", "merge", "update"]);

const TRANSACTION_VERBS: ReadonlySet<string> = new Set([
  "abort",
  "begin",
  "commit",
  "end",
  "release",
  "rollback",
  "savepoint",
  "start",
]);

const MAIN_VERBS: ReadonlySet<string> = new Set([...DML_VERBS, "select", "table", "values"]);

const wordsIn = (document: string, node: SyntaxNode) => {
  const words: string[] = [];

  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (WORD_NODES.has(child.name)) {
      words.push(document.slice(child.from, child.to).toLowerCase());
    }
  }

  return words;
};

const tokenOf = (document: string, node: SyntaxNode) => {
  if (WORD_NODES.has(node.name)) {
    return { kind: "word", word: document.slice(node.from, node.to).toLowerCase() } satisfies Token;
  }

  return (
    node.name === "Parens"
      ? { kind: "parens", words: wordsIn(document, node) }
      : { kind: "other", text: document.slice(node.from, node.to) }
  ) satisfies Token;
};

const tokensOf = (sql: string) => {
  let statement = PostgreSQL.language.parser.parse(sql).topNode.firstChild;

  while (statement !== null && statement.name !== "Statement") {
    statement = statement.nextSibling;
  }

  const tokens: Token[] = [];

  for (let node = statement?.firstChild ?? null; node !== null; node = node.nextSibling) {
    tokens.push(tokenOf(sql, node));
  }

  return tokens;
};

const wordAt = (tokens: readonly Token[], index: number) => {
  const token = tokens[index];

  return token?.kind === "word" ? token.word : null;
};

const hasWords = (tokens: readonly Token[], sequence: readonly string[]) =>
  tokens.some((_, start) =>
    sequence.every((word, offset) => wordAt(tokens, start + offset) === word),
  );

const kindOf = (statementClass: StatementClass, verb: string, confirm: boolean) =>
  ({ class: statementClass, confirm, verb }) satisfies StatementKind;

const topLevelInto = (tokens: readonly Token[]) =>
  tokens.some((token, index) => token.kind === "word" && token.word === "into" && index > 0);

const withKind = (tokens: readonly Token[]) => {
  const modifying = tokens.flatMap((token) =>
    token.kind === "parens" && DML_VERBS.has(token.words[0] ?? "") ? [token.words[0] ?? ""] : [],
  );

  const mainAt = tokens.findIndex(
    (token, index) =>
      token.kind === "word" && MAIN_VERBS.has(token.word) && wordAt(tokens, index - 1) !== "for",
  );

  const verb = wordAt(tokens, mainAt) ?? "select";

  const parenthesizedInto = tokens.some(
    (token) =>
      token.kind === "parens" && token.words[0] === "select" && token.words.includes("into"),
  );

  if (parenthesizedInto || (verb === "select" && topLevelInto(tokens.slice(Math.max(mainAt, 0))))) {
    return kindOf("schema", "SELECT INTO", false);
  }

  const changes = DML_VERBS.has(verb) ? verb : modifying[0];

  return changes === undefined
    ? kindOf("read", "WITH", false)
    : kindOf("write", changes.toUpperCase(), changes !== "insert");
};

const verbKind = (verb: string, tokens: readonly Token[]) => {
  const shown = verb.toUpperCase();

  if (verb === "with") {
    return withKind(tokens);
  }

  if (verb === "select") {
    return topLevelInto(tokens)
      ? kindOf("schema", "SELECT INTO", false)
      : kindOf("read", shown, false);
  }

  if (READ_VERBS.has(verb)) {
    return kindOf("read", shown, false);
  }

  if (TRANSACTION_VERBS.has(verb) || (verb === "prepare" && wordAt(tokens, 1) === "transaction")) {
    return kindOf("transaction", shown, false);
  }

  if (WRITE_VERBS.has(verb)) {
    return kindOf("write", shown, verb !== "insert" || hasWords(tokens, ["do", "update"]));
  }

  const replaces = verb === "create" && hasWords(tokens, ["or", "replace"]);

  return kindOf("schema", replaces ? "CREATE OR REPLACE" : shown, verb !== "create" || replaces);
};

const plainKind = (tokens: readonly Token[]) => {
  const [first] = tokens;

  if (first?.kind === "parens") {
    const opening = first.words[0] ?? "";

    if ((opening === "select" || opening === "with") && first.words.includes("into")) {
      return kindOf("schema", "SELECT INTO", false);
    }

    return MAIN_VERBS.has(opening) || opening === "with"
      ? kindOf("read", opening.toUpperCase(), false)
      : kindOf("schema", "", true);
  }

  if (first?.kind === "word") {
    return verbKind(first.word, tokens);
  }

  return kindOf("schema", first?.text.trim().split(/\s/u)[0]?.toUpperCase() ?? "", true);
};

const EXPLAIN_OPTIONS: ReadonlySet<string> = new Set(["analyse", "analyze", "verbose"]);

const explainKind = (tokens: readonly Token[]) => {
  let index = 1;
  let analyze = false;

  for (let token = tokens[index]; token !== undefined; token = tokens[index]) {
    if (token.kind === "parens") {
      analyze ||= token.words.some((word) => word === "analyze" || word === "analyse");
    } else if (token.kind === "word" && EXPLAIN_OPTIONS.has(token.word)) {
      analyze ||= token.word !== "verbose";
    } else {
      break;
    }

    index += 1;
  }

  const inner = plainKind(tokens.slice(index));

  return analyze && inner.class !== "read"
    ? kindOf(inner.class, `EXPLAIN ANALYZE ${inner.verb}`, inner.confirm)
    : kindOf("read", "EXPLAIN", false);
};

const classifyTokens = (tokens: readonly Token[]) =>
  wordAt(tokens, 0) === "explain" ? explainKind(tokens) : plainKind(tokens);

/** Classified from lang-sql's tokens: comments, strings and quoted names never decide it. */
export const statementKind = (sql: string) => classifyTokens(tokensOf(sql));

const CLASS_RANK: Record<StatementClass, number> = { read: 0, schema: 2, transaction: 3, write: 1 };

/** The class that reaches furthest: what a run of these statements needs. */
export const widestClass = (classes: readonly StatementClass[]) => {
  let widest: StatementClass = "read";

  for (const each of classes) {
    if (CLASS_RANK[each] > CLASS_RANK[widest]) {
      widest = each;
    }
  }

  return widest;
};

/**
 * The class of what Postgres says it ran (`UPDATE 3`, `CREATE TABLE`): the server checks it
 * against what the statement was classified as, after it ran and before the commit.
 */
export const commandClass = (command: string) =>
  classifyTokens(
    command
      .toLowerCase()
      .split(/\s+/u)
      .filter((word) => /^[a-z]/u.test(word))
      .map((word) => ({ kind: "word", word }) satisfies Token),
  ).class;
