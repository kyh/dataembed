import type { AccessMode } from "./data-source-schema.ts";
import { canWriteRows } from "./data-source-schema.ts";

const PLAIN_IDENTIFIER = /^[a-z_][a-z0-9_]*$/u;

const identifier = (name: string) =>
  PLAIN_IDENTIFIER.test(name) ? name : `"${name.replaceAll('"', '""')}"`;

/**
 * The SQL that makes the role dataembed asks for: rows to read (and write), nothing that changes
 * the schema. A connection whose role could run DDL is refused (`ddl_rights`) with this beside it.
 */
export const dataembedRoleSql = ({
  accessMode,
  database,
  schemas,
}: {
  accessMode: AccessMode;
  database: string;
  schemas: readonly string[];
}) => {
  const writes = canWriteRows(accessMode);
  const rows = writes ? "SELECT, INSERT, UPDATE, DELETE" : "SELECT";

  const perSchema = (schemas.length === 0 ? ["public"] : schemas).flatMap((name) => {
    const schema = identifier(name);

    return [
      `GRANT USAGE ON SCHEMA ${schema} TO dataembed;`,
      `GRANT ${rows} ON ALL TABLES IN SCHEMA ${schema} TO dataembed;`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT ${rows} ON TABLES TO dataembed;`,
      ...(writes
        ? [
            `GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${schema} TO dataembed;`,
            `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT USAGE ON SEQUENCES TO dataembed;`,
          ]
        : []),
    ];
  });

  return [
    "CREATE ROLE dataembed LOGIN PASSWORD 'a-long-random-password';",
    `GRANT CONNECT ON DATABASE ${identifier(database.trim() || "postgres")} TO dataembed;`,
    ...perSchema,
    "-- Before Postgres 15, every role may create tables in public:",
    "REVOKE CREATE ON SCHEMA public FROM PUBLIC;",
  ].join("\n");
};
