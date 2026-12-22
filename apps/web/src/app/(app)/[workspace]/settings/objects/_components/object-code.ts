import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";

type CodeObject = Pick<
  DataObject,
  "id" | "keyColumns" | "labelSingular" | "sourceSchema" | "sourceTable"
>;

type TableRef = Pick<DataObject, "id" | "sourceSchema" | "sourceTable">;

interface CodeColumn {
  hasDefault: boolean;
  isArray: boolean;
  nullable: boolean;
  name: string;
  options: string[] | null;
  reference: { columns: string[]; schema: string; table: string } | null;
  sourceType: string;
}

interface CodeTable {
  columns: CodeColumn[];
  primaryKey: readonly string[];
  schema: string;
  singular: string;
  table: string;
}

const OPTION_TYPES = new Set(["select", "multi_select"]);

/** The live columns of an object, with each reference's target table found among `tables`. */
export const codeTableOf = (
  object: CodeObject,
  fields: readonly Field[],
  tables: readonly TableRef[],
) => {
  const targets = new Map(tables.map((table) => [table.id, table]));

  return {
    columns: fields
      .filter(hasLiveColumn)
      .toSorted((a, b) => a.position - b.position)
      .map((field) => {
        const { reference } = field.config;
        const target = reference ? targets.get(reference.targetObjectId) : undefined;

        return {
          hasDefault: field.hasDefault,
          isArray: field.isArray,
          nullable: field.nullable,
          name: field.sourceColumn,
          options: OPTION_TYPES.has(field.type)
            ? (field.config.options ?? []).map((option) => option.value)
            : null,
          reference:
            reference && target
              ? {
                  columns: reference.targetColumns,
                  schema: target.sourceSchema,
                  table: target.sourceTable,
                }
              : null,
          sourceType: field.sourceType,
        } satisfies CodeColumn;
      }),
    primaryKey: object.keyColumns ?? [],
    schema: object.sourceSchema,
    singular: object.labelSingular,
    table: object.sourceTable,
  } satisfies CodeTable;
};

const RESERVED = new Set([
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "null",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const WORD = /[A-Za-z0-9]+/gu;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

const wordsOf = (text: string) =>
  (text.replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ").match(WORD) ?? []).map((word) =>
    word.toLowerCase(),
  );

const capitalized = (word: string) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

const safeIdentifier = (name: string, fallback: string) => {
  const usable = name === "" ? fallback : name;
  const leading = /^\d/u.test(usable) ? `_${usable}` : usable;

  return RESERVED.has(leading) ? `${leading}Table` : leading;
};

const camelCase = (text: string, fallback: string) => {
  const [first = "", ...rest] = wordsOf(text);

  return safeIdentifier(`${first}${rest.map(capitalized).join("")}`, fallback);
};

const pascalCase = (text: string, fallback: string) =>
  safeIdentifier(wordsOf(text).map(capitalized).join(""), fallback);

const propertyKey = (name: string) => (IDENTIFIER.test(name) ? name : JSON.stringify(name));

const literal = (text: string) => JSON.stringify(text);

const member = (object: string, key: string) =>
  IDENTIFIER.test(key) ? `${object}.${key}` : `${object}[${literal(key)}]`;

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

const QUOTED_QUALIFIED = /^"(?<schema>(?:[^"]|"")+)"\."(?<name>(?:[^"]|"")+)"$/u;

const enumOf = (sourceType: string) => {
  const groups = QUOTED_QUALIFIED.exec(sourceType)?.groups;

  return groups?.schema !== undefined && groups.name !== undefined
    ? { name: groups.name.replaceAll('""', '"'), schema: groups.schema.replaceAll('""', '"') }
    : null;
};

type ValueKind = "bigint" | "boolean" | "date" | "json" | "number" | "string" | "time" | "uuid";

const VALUE_KINDS = new Map<string, ValueKind>([
  ["bool", "boolean"],
  ["date", "date"],
  ["float4", "number"],
  ["float8", "number"],
  ["int2", "number"],
  ["int4", "number"],
  ["int8", "bigint"],
  ["json", "json"],
  ["jsonb", "json"],
  ["timestamp", "time"],
  ["timestamptz", "time"],
  ["uuid", "uuid"],
]);

const valueKindOf = (sourceType: string) => VALUE_KINDS.get(sourceType) ?? "string";

const TS_TYPES = {
  bigint: "number",
  boolean: "boolean",
  date: "string",
  json: "unknown",
  number: "number",
  string: "string",
  time: "Date",
  uuid: "string",
} as const satisfies Record<ValueKind, string>;

const ZOD_TYPES = {
  bigint: "z.number().int()",
  boolean: "z.boolean()",
  date: "z.iso.date()",
  json: "z.json()",
  number: "z.number()",
  string: "z.string()",
  time: "z.date()",
  uuid: "z.guid()",
} as const satisfies Record<ValueKind, string>;

const optionsOf = (column: CodeColumn) =>
  column.options !== null && column.options.length > 0 ? column.options : null;

const tsTypeOf = (column: CodeColumn) => {
  const options = optionsOf(column);

  const element = options
    ? options.map(literal).join(" | ")
    : TS_TYPES[valueKindOf(column.sourceType)];

  const single = options !== null && options.length > 1 ? `(${element})` : element;
  const value = column.isArray ? `${single}[]` : element;

  return column.nullable && value !== "unknown" ? `${value} | null` : value;
};

/** The row as a SQL client reads it, keyed by column. */
export const typescriptCode = (table: CodeTable) =>
  [
    `export interface ${pascalCase(table.singular, pascalCase(table.table, "Row"))} {`,
    ...table.columns.map((column) => `  ${propertyKey(column.name)}: ${tsTypeOf(column)};`),
    "}",
  ].join("\n");

const zodTypeOf = (column: CodeColumn) => {
  const options = optionsOf(column);

  const element = options
    ? `z.enum([${options.map(literal).join(", ")}])`
    : ZOD_TYPES[valueKindOf(column.sourceType)];

  const value = column.isArray ? `z.array(${element})` : element;

  return column.nullable ? `${value}.nullable()` : value;
};

export const zodCode = (table: CodeTable) => {
  const type = pascalCase(table.singular, pascalCase(table.table, "Row"));
  const schema = `${camelCase(type, "row")}Schema`;

  return [
    'import { z } from "zod";',
    "",
    `export const ${schema} = z.object({`,
    ...table.columns.map((column) => `  ${propertyKey(column.name)}: ${zodTypeOf(column)},`),
    "});",
    "",
    `export type ${type} = z.infer<typeof ${schema}>;`,
  ].join("\n");
};

const DRIZZLE_BUILDERS = new Map<string, { args?: string; builder: string }>([
  ["bool", { builder: "boolean" }],
  ["bpchar", { builder: "char" }],
  ["cidr", { builder: "cidr" }],
  ["date", { builder: "date" }],
  ["float4", { builder: "real" }],
  ["float8", { builder: "doublePrecision" }],
  ["inet", { builder: "inet" }],
  ["int2", { builder: "smallint" }],
  ["int4", { builder: "integer" }],
  ["int8", { args: '{ mode: "number" }', builder: "bigint" }],
  ["interval", { builder: "interval" }],
  ["json", { builder: "json" }],
  ["jsonb", { builder: "jsonb" }],
  ["macaddr", { builder: "macaddr" }],
  ["numeric", { builder: "numeric" }],
  ["text", { builder: "text" }],
  ["time", { builder: "time" }],
  ["timestamp", { builder: "timestamp" }],
  ["timestamptz", { args: "{ withTimezone: true }", builder: "timestamp" }],
  ["timetz", { args: "{ withTimezone: true }", builder: "time" }],
  ["uuid", { builder: "uuid" }],
  ["varchar", { builder: "varchar" }],
]);

interface DrizzlePlan {
  customTypes: Map<string, string>;
  enums: Map<string, { name: string; schema: string; values: string[] }>;
  imports: Set<string>;
}

const schemaVariable = (schema: string) => camelCase(`${schema} schema`, "schema");

const isPublic = (schema: string) => schema === "public";

const drizzleColumnOf = (column: CodeColumn, plan: DrizzlePlan) => {
  const named = enumOf(column.sourceType);

  if (named) {
    const variable = camelCase(named.name, "enumType");

    plan.enums.set(variable, { ...named, values: column.options ?? [] });

    if (isPublic(named.schema)) {
      plan.imports.add("pgEnum");
    }

    return `${variable}()`;
  }

  const known = DRIZZLE_BUILDERS.get(column.sourceType);

  if (!known) {
    const variable = camelCase(column.sourceType, "customColumn");
    plan.customTypes.set(variable, column.sourceType);
    plan.imports.add("customType");

    return `${variable}()`;
  }

  plan.imports.add(known.builder);
  const options = optionsOf(column);

  if (options && known.builder === "text") {
    return `text({ enum: [${options.map(literal).join(", ")}] })`;
  }

  return `${known.builder}(${known.args ?? ""})`;
};

const enumDeclaration = (
  variable: string,
  declared: { name: string; schema: string; values: string[] },
) => {
  const values = `[${declared.values.map(literal).join(", ")}]`;
  const maker = isPublic(declared.schema) ? "pgEnum" : `${schemaVariable(declared.schema)}.enum`;

  return `export const ${variable} = ${maker}(${literal(declared.name)}, ${values});`;
};

export const drizzleCode = (table: CodeTable) => {
  const plan: DrizzlePlan = { customTypes: new Map(), enums: new Map(), imports: new Set() };
  const variable = camelCase(table.table, "table");
  const single = table.primaryKey.length === 1 ? table.primaryKey[0] : undefined;

  const columns = table.columns.map((column) => {
    const chain = [drizzleColumnOf(column, plan)];

    if (column.isArray) {
      chain.push("array()");
    }

    if (column.name === single) {
      chain.push("primaryKey()");
    } else if (!column.nullable) {
      chain.push("notNull()");
    }

    if (column.reference) {
      const [target] = column.reference.columns;
      const targetTable = camelCase(column.reference.table, "table");
      chain.push(`references(() => ${member(targetTable, target ?? "id")})`);
    }

    return `  ${propertyKey(column.name)}: ${chain.join(".")},`;
  });

  const composite = table.primaryKey.length > 1;

  if (composite) {
    plan.imports.add("primaryKey");
  }

  const schemas = new Set(
    [table.schema, ...[...plan.enums.values()].map((declared) => declared.schema)].filter(
      (schema) => !isPublic(schema),
    ),
  );

  if (schemas.size > 0) {
    plan.imports.add("pgSchema");
  }

  if (isPublic(table.schema)) {
    plan.imports.add("pgTable");
  }

  const maker = isPublic(table.schema) ? "pgTable" : `${schemaVariable(table.schema)}.table`;
  const keyColumns = table.primaryKey.map((column) => member("table", column)).join(", ");

  return [
    `import { ${[...plan.imports].toSorted().join(", ")} } from "drizzle-orm/pg-core";`,
    "",
    ...[...schemas].map(
      (schema) => `export const ${schemaVariable(schema)} = pgSchema(${literal(schema)});`,
    ),
    ...[...plan.customTypes].map(
      ([name, sourceType]) =>
        `const ${name} = customType<{ data: string }>({ dataType: () => ${literal(sourceType)} });`,
    ),
    ...[...plan.enums].map(([name, declared]) => enumDeclaration(name, declared)),
    ...(schemas.size > 0 || plan.customTypes.size > 0 || plan.enums.size > 0 ? [""] : []),
    `export const ${variable} = ${maker}(`,
    `  ${literal(table.table)},`,
    "  {",
    ...columns.map((line) => `  ${line}`),
    "  },",
    ...(composite ? [`  (table) => [primaryKey({ columns: [${keyColumns}] })],`] : []),
    ");",
  ].join("\n");
};

const sqlTypeOf = (sourceType: string) => {
  if (enumOf(sourceType) || /^[a-z_][a-z0-9_]*$/u.test(sourceType)) {
    return sourceType === "char" ? '"char"' : sourceType;
  }

  const [schema, ...name] = sourceType.split(".");

  return name.length > 0 && schema !== undefined
    ? `${quoteIdent(schema)}.${quoteIdent(name.join("."))}`
    : quoteIdent(sourceType);
};

const qualified = (schema: string, table: string) => `${quoteIdent(schema)}.${quoteIdent(table)}`;

const columnList = (columns: readonly string[]) => columns.map(quoteIdent).join(", ");

/** Defaults aren't in it: the metadata knows a column has one, not what it is. */
export const ddlCode = (table: CodeTable) => {
  const lines = [
    ...table.columns.map(
      (column) =>
        `${quoteIdent(column.name)} ${sqlTypeOf(column.sourceType)}${column.isArray ? "[]" : ""}${column.nullable ? "" : " NOT NULL"}`,
    ),
    ...(table.primaryKey.length > 0 ? [`PRIMARY KEY (${columnList(table.primaryKey)})`] : []),
    ...table.columns.flatMap((column) =>
      column.reference
        ? [
            `FOREIGN KEY (${quoteIdent(column.name)}) REFERENCES ${qualified(column.reference.schema, column.reference.table)} (${columnList(column.reference.columns)})`,
          ]
        : [],
    ),
  ];

  return [
    `CREATE TABLE ${qualified(table.schema, table.table)} (`,
    lines.map((line) => `  ${line}`).join(",\n"),
    ");",
  ].join("\n");
};

const PRISMA_NAME = /^[A-Za-z][A-Za-z0-9_]*$/u;

const prismaName = (name: string, fallback: string) => {
  if (PRISMA_NAME.test(name)) {
    return name;
  }

  const words = name.match(WORD)?.join("_") ?? "";

  return PRISMA_NAME.test(words) ? words : `${fallback}_${words}`.replace(/_$/u, "");
};

const PRISMA_TYPES = new Map<string, { native?: string; type: string }>([
  ["bool", { type: "Boolean" }],
  ["bpchar", { native: "@db.Char", type: "String" }],
  ["bytea", { type: "Bytes" }],
  ["date", { native: "@db.Date", type: "DateTime" }],
  ["float4", { native: "@db.Real", type: "Float" }],
  ["float8", { type: "Float" }],
  ["inet", { native: "@db.Inet", type: "String" }],
  ["int2", { native: "@db.SmallInt", type: "Int" }],
  ["int4", { type: "Int" }],
  ["int8", { type: "BigInt" }],
  ["json", { native: "@db.Json", type: "Json" }],
  ["jsonb", { type: "Json" }],
  ["numeric", { type: "Decimal" }],
  ["text", { type: "String" }],
  ["time", { native: "@db.Time", type: "DateTime" }],
  ["timestamp", { native: "@db.Timestamp", type: "DateTime" }],
  ["timestamptz", { native: "@db.Timestamptz", type: "DateTime" }],
  ["uuid", { native: "@db.Uuid", type: "String" }],
  ["varchar", { native: "@db.VarChar", type: "String" }],
]);

interface PrismaEnum {
  name: string;
  source: { name: string; schema: string };
  values: string[];
}

const prismaTypeOf = (column: CodeColumn, enums: Map<string, PrismaEnum>) => {
  const named = enumOf(column.sourceType);

  if (named) {
    const name = prismaName(named.name, "Enum");
    enums.set(name, { name, source: named, values: column.options ?? [] });

    return { native: null, type: name };
  }

  const known = PRISMA_TYPES.get(column.sourceType);

  return known
    ? { native: known.native ?? null, type: known.type }
    : { native: null, type: `Unsupported(${literal(column.sourceType)})` };
};

const modifierOf = (column: CodeColumn) => {
  if (column.isArray) {
    return "[]";
  }

  return column.nullable ? "?" : "";
};

const mapped = (name: string, source: string) =>
  name === source ? [] : [`@map(${literal(source)})`];

const enumBlock = (declared: PrismaEnum, multiSchema: boolean) => [
  `enum ${declared.name} {`,
  ...declared.values.map((value) => {
    const name = prismaName(value, "value");

    return `  ${[name, ...mapped(name, value)].join(" ")}`;
  }),
  ...(declared.name === declared.source.name ? [] : [`  @@map(${literal(declared.source.name)})`]),
  ...(multiSchema ? [`  @@schema(${literal(declared.source.schema)})`] : []),
  "}",
];

/**
 * A model as `prisma db pull` names it: after the table and its columns, mapped where Prisma can't
 * spell them. Once it reaches a schema other than public, every block names its own.
 */
export const prismaCode = (table: CodeTable) => {
  const enums = new Map<string, PrismaEnum>();
  const model = prismaName(table.table, "Model");
  const single = table.primaryKey.length === 1 ? table.primaryKey[0] : undefined;
  const taken = new Set(table.columns.map((column) => prismaName(column.name, "column")));

  const fields = table.columns.flatMap((column) => {
    const name = prismaName(column.name, "column");
    const { native, type } = prismaTypeOf(column, enums);

    const attributes = [
      ...(column.name === single ? ["@id"] : []),
      ...(column.hasDefault ? ["@default(dbgenerated())"] : []),
      ...mapped(name, column.name),
      ...(native === null ? [] : [native]),
    ];

    const scalar = [name, `${type}${modifierOf(column)}`, ...attributes].join(" ");

    if (!column.reference) {
      return [scalar];
    }

    const target = prismaName(column.reference.table, "Model");
    const relation = taken.has(target) ? `${target}_${name}` : target;
    taken.add(relation);
    const references = column.reference.columns.map((one) => prismaName(one, "column"));

    return [
      scalar,
      `${relation} ${target}? @relation(fields: [${name}], references: [${references.join(", ")}])`,
    ];
  });

  const keyFields = table.primaryKey.map((column) => prismaName(column, "column"));

  const multiSchema = [
    table.schema,
    ...[...enums.values()].map(({ source }) => source.schema),
    ...table.columns.flatMap(({ reference }) => (reference ? [reference.schema] : [])),
  ].some((schema) => !isPublic(schema));

  return [
    `model ${model} {`,
    ...fields.map((field) => `  ${field}`),
    ...(table.primaryKey.length > 1 || model !== table.table || multiSchema ? [""] : []),
    ...(table.primaryKey.length > 1 ? [`  @@id([${keyFields.join(", ")}])`] : []),
    ...(model === table.table ? [] : [`  @@map(${literal(table.table)})`]),
    ...(multiSchema ? [`  @@schema(${literal(table.schema)})`] : []),
    "}",
    ...[...enums.values()].flatMap((declared) => ["", ...enumBlock(declared, multiSchema)]),
  ].join("\n");
};

/** Kysely's table interface and the `Database` entry naming it; a column with a default is `Generated`. */
export const kyselyCode = (table: CodeTable) => {
  const name = pascalCase(table.table, "Row");
  const generated = table.columns.some((column) => column.hasDefault);
  const key = isPublic(table.schema) ? table.table : `${table.schema}.${table.table}`;

  return [
    ...(generated ? ['import type { Generated } from "kysely";', ""] : []),
    `export interface ${name} {`,
    ...table.columns.map((column) => {
      const type = tsTypeOf(column);

      return `  ${propertyKey(column.name)}: ${column.hasDefault ? `Generated<${type}>` : type};`;
    }),
    "}",
    "",
    "export interface Database {",
    `  ${propertyKey(key)}: ${name};`,
    "}",
  ].join("\n");
};
