import { PostgreSQL } from "@codemirror/lang-sql";

type SyntaxNode = ReturnType<typeof PostgreSQL.language.parser.parse>["topNode"];

const STATEMENT_CLASSES = ["read", "write", "schema", "transaction"] as const;

type StatementClass = (typeof STATEMENT_CLASSES)[number];

interface StatementKind {
  class: StatementClass;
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

const kindOf = (statementClass: StatementClass, verb: string) =>
  ({ class: statementClass, verb }) satisfies StatementKind;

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
    return kindOf("schema", "SELECT INTO");
  }

  const changes = DML_VERBS.has(verb) ? verb : modifying[0];

  return changes === undefined ? kindOf("read", "WITH") : kindOf("write", changes.toUpperCase());
};

const verbKind = (verb: string, tokens: readonly Token[]) => {
  const shown = verb.toUpperCase();

  if (verb === "with") {
    return withKind(tokens);
  }

  if (verb === "select") {
    return topLevelInto(tokens) ? kindOf("schema", "SELECT INTO") : kindOf("read", shown);
  }

  if (READ_VERBS.has(verb)) {
    return kindOf("read", shown);
  }

  if (TRANSACTION_VERBS.has(verb) || (verb === "prepare" && wordAt(tokens, 1) === "transaction")) {
    return kindOf("transaction", shown);
  }

  if (WRITE_VERBS.has(verb)) {
    return kindOf("write", shown);
  }

  const replaces = verb === "create" && hasWords(tokens, ["or", "replace"]);

  return kindOf("schema", replaces ? "CREATE OR REPLACE" : shown);
};

const plainKind = (tokens: readonly Token[]) => {
  const [first] = tokens;

  if (first?.kind === "parens") {
    const opening = first.words[0] ?? "";

    if ((opening === "select" || opening === "with") && first.words.includes("into")) {
      return kindOf("schema", "SELECT INTO");
    }

    return MAIN_VERBS.has(opening) || opening === "with"
      ? kindOf("read", opening.toUpperCase())
      : kindOf("schema", "");
  }

  if (first?.kind === "word") {
    return verbKind(first.word, tokens);
  }

  return kindOf("schema", first?.text.trim().split(/\s/u)[0]?.toUpperCase() ?? "");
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
    ? kindOf(inner.class, `EXPLAIN ANALYZE ${inner.verb}`)
    : kindOf("read", "EXPLAIN");
};

const classifyTokens = (tokens: readonly Token[]) =>
  wordAt(tokens, 0) === "explain" ? explainKind(tokens) : plainKind(tokens);

/**
 * How far a statement reaches, and its verb, from lang-sql's tokens (comments, strings and quoted
 * names never decide it): `read` changes nothing, `write` changes rows, `schema` the schema or
 * anything else a role may do (`DO`, `CALL`, `COPY`, `VACUUM`), `transaction` is transaction
 * control. Only `read` runs; Postgres's `READ ONLY` is the boundary, this the clearer refusal.
 */
export const statementKind = (sql: string) => classifyTokens(tokensOf(sql));
