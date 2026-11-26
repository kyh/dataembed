import { PostgreSQL } from "@codemirror/lang-sql";
import { statementKind } from "@repo/contract/sql/statement-kind";

interface Leaf {
  from: number;
  name: string;
  text: string;
  to: number;
}

const isComment = (name: string) => name === "LineComment" || name === "BlockComment";

const leavesOf = (sql: string) => {
  const leaves: Leaf[] = [];
  const cursor = PostgreSQL.language.parser.parse(sql).cursor();

  do {
    const leaf = cursor.node.firstChild === null && !isComment(cursor.name);
    const last = leaves.at(-1);

    if (leaf && cursor.name === "String" && last?.name === "String" && last.to === cursor.from) {
      leaves[leaves.length - 1] = { ...last, text: sql.slice(last.from, cursor.to), to: cursor.to };
    } else if (leaf && cursor.name !== "Script" && cursor.name !== "Statement") {
      leaves.push({
        from: cursor.from,
        name: cursor.name,
        text: sql.slice(cursor.from, cursor.to),
        to: cursor.to,
      });
    }
  } while (cursor.next());

  return leaves;
};

type Literal = boolean | number | string;

const COMPARISONS: ReadonlySet<string> = new Set(["!=", "<", "<=", "<>", "=", ">", ">="]);

const AFTER_WORDS: ReadonlySet<string> = new Set(["ilike", "like", "limit", "offset"]);

const PLAIN_STRING = /^'(?<body>(?:[^']|'')*)'$/u;

const literalOf = (leaf: Leaf) => {
  if (leaf.name === "Number" && /^\d+(?:\.\d+)?$/u.test(leaf.text)) {
    return Number(leaf.text);
  }

  const body = leaf.name === "String" ? PLAIN_STRING.exec(leaf.text)?.groups?.body : undefined;

  return body === undefined ? null : body.replaceAll("''", "'");
};

const parameterSlot = (leaves: readonly Leaf[], index: number) => {
  const before = leaves[index - 1];

  if (before === undefined) {
    return false;
  }

  return (
    (before.name === "Operator" && COMPARISONS.has(before.text)) ||
    (before.name === "Keyword" && AFTER_WORDS.has(before.text.toLowerCase()))
  );
};

interface Piece {
  text: string;
  value: Literal | null;
}

/**
 * The statement cut at the literals a parameter can stand for: a string or number compared to
 * something (`= 'x'`, `> 5`, `LIKE '%a'`) or a LIMIT or OFFSET. Anything else (a typed literal like
 * `DATE '…'`, an `E''` or dollar-quoted string) stays in the text, where a parameter would change
 * what it means.
 */
export const parameterized = (sql: string) => {
  const leaves = leavesOf(sql);
  const pieces: Piece[] = [];
  let at = 0;

  for (const [index, leaf] of leaves.entries()) {
    const value = parameterSlot(leaves, index) ? literalOf(leaf) : null;

    if (value !== null) {
      pieces.push({ text: sql.slice(at, leaf.from), value });
      at = leaf.to;
    }
  }

  pieces.push({ text: sql.slice(at), value: null });

  return pieces;
};

const templateText = (text: string) =>
  text.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${");

const jsValue = (value: Literal) => JSON.stringify(value);

const template = (pieces: readonly Piece[]) =>
  pieces
    .map(
      ({ text, value }) => `${templateText(text)}${value === null ? "" : `\${${jsValue(value)}}`}`,
    )
    .join("");

const indented = (sql: string) =>
  sql
    .trim()
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");

const withoutSemicolon = (sql: string) => sql.trim().replace(/;\s*$/u, "");

const pgSnippet = (sql: string) => {
  const pieces = parameterized(withoutSemicolon(sql));
  let index = 0;
  const values: Literal[] = [];

  const text = pieces
    .map(({ text: part, value }) => {
      if (value === null) {
        return part;
      }

      index += 1;
      values.push(value);

      return `${part}$${index}`;
    })
    .join("");

  return [
    "const { rows } = await client.query(",
    `  \`\n${indented(templateText(text))}\n  \`,`,
    `  [${values.map(jsValue).join(", ")}],`,
    ");",
  ].join("\n");
};

const drizzleSnippet = (sql: string) =>
  [
    'import { sql } from "drizzle-orm";',
    "",
    "const rows = await db.execute(sql`",
    indented(template(parameterized(withoutSemicolon(sql)))),
    "`);",
  ].join("\n");

const kyselyTemplate = (sql: string) =>
  [
    'import { sql } from "kysely";',
    "",
    "const { rows } = await sql`",
    indented(template(parameterized(withoutSemicolon(sql)))),
    "`.execute(db);",
  ].join("\n");

const NAME = /^[a-z_][a-z0-9_$]*$/u;

interface SimpleSelect {
  columns: readonly string[] | null;
  limit: number | null;
  offset: number | null;
  order: readonly { column: string; direction: "asc" | "desc" }[];
  table: string;
  where: readonly { column: string; op: string; value: Literal }[];
}

const STRUCTURE: ReadonlySet<string> = new Set([
  "all",
  "and",
  "as",
  "asc",
  "by",
  "desc",
  "distinct",
  "from",
  "group",
  "having",
  "join",
  "limit",
  "offset",
  "on",
  "or",
  "order",
  "select",
  "union",
  "where",
]);

const isName = (leaf: Leaf | undefined) =>
  leaf !== undefined &&
  (leaf.name === "Identifier" || leaf.name === "Keyword") &&
  NAME.test(leaf.text) &&
  !STRUCTURE.has(leaf.text.toLowerCase());

const wordIs = (leaf: Leaf | undefined, word: string) =>
  leaf !== undefined && leaf.name === "Keyword" && leaf.text.toLowerCase() === word;

const KYSELY_OPS: ReadonlySet<string> = new Set([...COMPARISONS, "like", "ilike"]);

const readerOf = (leaves: readonly Leaf[]) => {
  let at = 0;

  return {
    done: () => at >= leaves.length || (at === leaves.length - 1 && leaves[at]?.text === ";"),
    name: () => {
      const leaf = leaves[at];

      if (!isName(leaf) || leaf === undefined) {
        return null;
      }

      at += 1;

      return leaf.text;
    },
    peek: (offset = 0) => leaves[at + offset],
    skip: () => {
      at += 1;
    },
    word: (word: string) => {
      if (!wordIs(leaves[at], word)) {
        return false;
      }

      at += 1;

      return true;
    },
  };
};

type Reader = ReturnType<typeof readerOf>;

const readColumns = (reader: Reader) => {
  if (reader.peek()?.text === "*") {
    reader.skip();

    return { columns: null, ok: true };
  }

  const columns: string[] = [];

  for (let name = reader.name(); name !== null; name = reader.name()) {
    columns.push(name);

    if (reader.peek()?.text !== ",") {
      break;
    }

    reader.skip();
  }

  return { columns, ok: columns.length > 0 };
};

const readTable = (reader: Reader) => {
  const first = reader.name();

  if (first === null || reader.peek()?.text !== ".") {
    return first;
  }

  reader.skip();
  const second = reader.name();

  return second === null ? null : `${first}.${second}`;
};

const readWhere = (reader: Reader) => {
  const where: SimpleSelect["where"][number][] = [];

  if (!reader.word("where")) {
    return where;
  }

  do {
    const column = reader.name();
    const op = reader.peek();
    reader.skip();
    const value = reader.peek();
    reader.skip();
    const literal = value === undefined ? null : literalOf(value);
    const opText = op?.text.toLowerCase() ?? "";

    if (column === null || literal === null || !KYSELY_OPS.has(opText)) {
      return null;
    }

    where.push({ column, op: opText, value: literal });
  } while (reader.word("and"));

  return where;
};

const readOrder = (reader: Reader) => {
  const order: SimpleSelect["order"][number][] = [];

  if (!(reader.word("order") && reader.word("by"))) {
    return order;
  }

  do {
    const column = reader.name();

    if (column === null) {
      return null;
    }

    const direction = reader.word("desc") ? "desc" : "asc";

    if (direction === "asc") {
      reader.word("asc");
    }

    order.push({ column, direction });
  } while (reader.peek()?.text === "," && (reader.skip(), true));

  return order;
};

const readCount = (reader: Reader, word: string) => {
  if (!reader.word(word)) {
    return null;
  }

  const leaf = reader.peek();
  reader.skip();
  const value = leaf === undefined ? null : literalOf(leaf);

  return Number.isInteger(value) ? Number(value) : Number.NaN;
};

/** A SELECT of columns (or `*`) from one table, ANDed comparisons, an ORDER BY, LIMIT and OFFSET: or null. */
export const simpleSelectOf = (sql: string) => {
  if (statementKind(sql).verb !== "SELECT") {
    return null;
  }

  const reader = readerOf(leavesOf(sql));

  if (!reader.word("select")) {
    return null;
  }

  const { columns, ok } = readColumns(reader);
  const table = ok && reader.word("from") ? readTable(reader) : null;
  const where = table === null ? null : readWhere(reader);
  const order = where === null ? null : readOrder(reader);
  const limit = order === null ? null : readCount(reader, "limit");
  const offset = order === null ? null : readCount(reader, "offset");

  if (
    table === null ||
    where === null ||
    order === null ||
    Number.isNaN(limit) ||
    Number.isNaN(offset) ||
    !reader.done()
  ) {
    return null;
  }

  return { columns, limit, offset, order, table, where } satisfies SimpleSelect;
};

const kyselyBuilder = (select: SimpleSelect) =>
  [
    "const rows = await db",
    `  .selectFrom(${jsValue(select.table)})`,
    select.columns === null
      ? "  .selectAll()"
      : `  .select([${select.columns.map(jsValue).join(", ")}])`,
    ...select.where.map(
      ({ column, op, value }) => `  .where(${jsValue(column)}, ${jsValue(op)}, ${jsValue(value)})`,
    ),
    ...select.order.map(
      ({ column, direction }) => `  .orderBy(${jsValue(column)}, ${jsValue(direction)})`,
    ),
    ...(select.limit === null ? [] : [`  .limit(${select.limit})`]),
    ...(select.offset === null ? [] : [`  .offset(${select.offset})`]),
    "  .execute();",
  ].join("\n");

export const CODE_TARGETS = ["pg", "drizzle", "kysely"] as const;

export type CodeTarget = (typeof CODE_TARGETS)[number];

/**
 * The statement as TypeScript: node-postgres's parameterized query, Drizzle's `sql` template (its
 * query builder needs your schema's table objects, which the console can't know), or Kysely's
 * builder where the statement is a simple SELECT and its `sql` template otherwise. `builder` says
 * which Kysely gave.
 */
export const codeOf = (sql: string, target: CodeTarget) => {
  switch (target) {
    case "pg": {
      return { builder: false, code: pgSnippet(sql) };
    }

    case "drizzle": {
      return { builder: false, code: drizzleSnippet(sql) };
    }

    case "kysely": {
      const select = simpleSelectOf(sql);

      return select === null
        ? { builder: false, code: kyselyTemplate(sql) }
        : { builder: true, code: kyselyBuilder(select) };
    }

    default: {
      const exhaustive: never = target;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
