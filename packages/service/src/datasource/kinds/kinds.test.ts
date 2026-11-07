// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import {
  DATA_SOURCE_KIND_IDS,
  DATA_SOURCE_KINDS,
  isConnectableKind,
} from "@repo/contract/data-source/kinds";

import { ORPCError } from "@orpc/server";

import { toClientError } from "../../crm/errors";
import { dbSuiteSkip } from "../../testing/db-suite";
import { DataSourceError } from "../errors";
import { closeManagedPool, getManagedPool } from "../postgres/pool-cache";
import type { ObjectBinding } from "../source";
import { DATA_SOURCE_KIND_SERVERS, kindServerOf } from ".";

/** A failure's code and message, and the code a client is answered with. */
const codesOf = (error: Error) => {
  assert.ok(error instanceof DataSourceError);
  const answered = toClientError(error);
  assert.ok(answered instanceof ORPCError);
  return { answered: answered.code, code: error.code, message: error.message };
};

/**
 * The kinds' servers: one per declared kind, shaped by its declaration, and what each does that
 * no other kind does (the workspace database's schema and outages, a connected database's CA).
 */
describe("data-source kind servers", () => {
  test("every declared kind has its server: ddl exactly when declared, connect members when connectable", () => {
    assert.deepEqual(
      Object.keys(DATA_SOURCE_KIND_SERVERS).toSorted(),
      DATA_SOURCE_KIND_IDS.toSorted(),
    );
    for (const kind of DATA_SOURCE_KIND_IDS) {
      const server = kindServerOf(kind);
      assert.equal(server.ddl !== null, DATA_SOURCE_KINDS[kind].capabilities.ddl, kind);
      assert.equal("testConnection" in server && "evict" in server, isConnectableKind(kind), kind);
      assert.equal("release" in server, !isConnectableKind(kind), kind);
    }
  });

  test("the workspace database's schema is its connection's", () => {
    assert.equal(kindServerOf("managed").ddl.schemaOf({ schema: "ws_0123abcd" }), "ws_0123abcd");
    assert.throws(() => kindServerOf("managed").ddl.schemaOf({}));
  });

  test("a CA that doesn't parse is refused before anything connects", async () => {
    await assert.rejects(
      kindServerOf("postgres").testConnection({
        accessMode: "read_only",
        connection: {
          ca: "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----",
          database: "crm",
          host: "db.example.invalid",
          kind: "postgres",
          password: "secret",
          port: 5432,
          sslMode: "verify-full",
          username: "crm",
        },
      }),
      (error: Error) =>
        error instanceof DataSourceError &&
        error.code === "validation" &&
        error.column === "ca" &&
        error.message === "The CA certificate can't be read.",
    );
  });
});

describe("the workspace database, unavailable", { skip: dbSuiteSkip }, () => {
  const schema = `ws_outage_${randomBytes(4).toString("hex")}`;

  after(async () => {
    await getManagedPool().unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await closeManagedPool();
  });

  /** A view of the schema whose `name` raises SQLSTATE `code` when read. */
  const failingView = async (view: string, code: string) => {
    await getManagedPool().unsafe(
      `CREATE FUNCTION "${schema}"."${view}_name"() RETURNS text LANGUAGE plpgsql AS $$
         BEGIN RAISE EXCEPTION 'raised for the test' USING ERRCODE = '${code}'; END $$;
       CREATE VIEW "${schema}"."${view}" AS SELECT 1 AS id, "${schema}"."${view}_name"() AS name;`,
    );
  };

  const read = (view: string) => {
    const { typeMap } = kindServerOf("managed");
    const binding: ObjectBinding = {
      columns: [
        typeMap.bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
        typeMap.bindColumn({ isArray: false, name: "name", sourceType: "text" }),
      ],
      primaryKey: null,
      schema,
      table: view,
    };
    const source = kindServerOf("managed").open({
      accessMode: "read_write",
      cacheKey: `${randomUUID()}:1`,
      connection: { schema },
      credentials: {},
      organizationId: randomUUID(),
    });
    return source.reader.list({
      cursor: null,
      filter: null,
      limit: 1,
      now: new Date(),
      object: binding,
      search: null,
      select: ["name"],
      sorts: [],
      timeZone: "UTC",
    });
  };

  test("an outage of our database answers SERVICE_UNAVAILABLE; a query it rejects doesn't", async () => {
    await getManagedPool().unsafe(`CREATE SCHEMA "${schema}"`);
    // 57P03: the server can't take connections now (starting up); 22012: division by zero.
    await failingView("starting", "57P03");
    await failingView("dividing", "22012");
    await assert.rejects(read("starting"), (error: Error) => {
      assert.deepEqual(codesOf(error), {
        answered: "SERVICE_UNAVAILABLE",
        code: "unavailable",
        message: "The database isn't available right now. Try again in a moment.",
      });
      return true;
    });
    await assert.rejects(read("dividing"), (error: Error) => {
      const { answered, code } = codesOf(error);
      assert.notEqual(code, "unavailable");
      assert.notEqual(answered, "SERVICE_UNAVAILABLE");
      return true;
    });
  });
});
