import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parsePgpass, parsePgService, pgpassLines, pgpassPasswordFor } from "./pgpass.ts";

describe(".pgpass", () => {
  test("reads each line's host, port, database and user, its escapes and wildcards", () => {
    const found = parsePgpass(
      [
        "# a comment",
        "localhost:10001:crm:reader:s3cr\\:et",
        "100.101.102.103:*:*:postgres:pw\\\\x",
        "*:5432:any:anyone:skipped",
        "too:few",
        "",
      ].join("\n"),
    );

    assert.deepEqual(
      found.map(({ database, host, password, port, user }) => ({
        database,
        host,
        password,
        port,
        user,
      })),
      [
        { database: "crm", host: "localhost", password: "s3cr:et", port: 10_001, user: "reader" },
        {
          database: null,
          host: "100.101.102.103",
          password: "pw\\x",
          port: 5432,
          user: "postgres",
        },
      ],
    );
  });
});

const login = (host: string, port: number, user: string) => ({
  database: "anything",
  host,
  port,
  user,
});

describe(".pgpass lookup", () => {
  test("a `*` matches any host, port, database or user, the first matching line winning", () => {
    const lines = pgpassLines(
      ["localhost:5432:crm:kim:a", "db.internal:*:*:app:b", "bad:port:*:*:never", "*:*:*:*:c"].join(
        "\n",
      ),
    );

    assert.equal(pgpassPasswordFor(lines, login("db.internal", 6543, "app")), "b");
    assert.equal(pgpassPasswordFor(lines, login("localhost", 5432, "kim")), "c", "crm only");
    assert.equal(pgpassPasswordFor(lines, login("bad", 5432, "kim")), "c");
    assert.equal(pgpassPasswordFor([], login("localhost", 5432, "kim")), null);
  });

  test("a blank field matches nothing, as libpq reads it", () => {
    const lines = pgpassLines(
      [":5432:*:*:a", "db.internal::*:*:b", "db.internal:*:*::c"].join("\n"),
    );

    assert.deepEqual(lines, []);
    assert.equal(pgpassPasswordFor(lines, login("db.internal", 5432, "app")), null);
  });
});

describe("pg_service.conf", () => {
  test("reads each section with a host; a socket connection is left out", () => {
    const found = parsePgService(
      [
        "[warehouse]",
        "host=db.tail1234.ts.net",
        "port = 6543",
        "dbname=analytics",
        "user=kim",
        "password=hunter2",
        "",
        "[local-socket]",
        "host=/var/run/postgresql",
        "dbname=postgres",
        "# a comment = here",
      ].join("\n"),
    );

    assert.deepEqual(found, [
      {
        database: "analytics",
        host: "db.tail1234.ts.net",
        name: "warehouse",
        password: "hunter2",
        port: 6543,
        source: "pg_service",
        user: "kim",
      },
    ]);
  });
});
