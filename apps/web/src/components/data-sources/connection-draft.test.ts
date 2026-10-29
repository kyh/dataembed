import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ConnectionDraft } from "./connection-draft";
import { connectionOf, EMPTY_CONNECTION, namedConnectionOf } from "./connection-draft";

const draft = (patch: Partial<ConnectionDraft>): ConnectionDraft => ({
  ...EMPTY_CONNECTION,
  database: "crm",
  host: "db.example.com",
  name: "Production",
  password: "secret",
  username: "reader",
  ...patch,
});

describe("connectionOf", () => {
  test("sends the details as the contract takes them: trimmed, the port a number", () => {
    const { connection, errors } = connectionOf(
      draft({
        database: " crm ",
        host: " db.example.com ",
        port: "6543",
        schemas: "public, sales,",
      }),
    );
    assert.equal(errors, null);
    assert.deepEqual(connection, {
      accessMode: "read_only",
      database: "crm",
      host: "db.example.com",
      password: "secret",
      port: 6543,
      schemas: ["public", "sales"],
      sslMode: "verify-full",
      username: "reader",
    });
  });

  test("puts what the contract refuses under the field that holds it", () => {
    const { connection, errors } = connectionOf(
      draft({ database: "d".repeat(64), host: "db.example.com:5432", port: "70000", schemas: " " }),
    );
    assert.equal(connection, null);
    assert.deepEqual(errors, {
      database: "Enter the database name, at most 63 characters.",
      host: "Put the port in the port field, not the host",
      port: "The port is a number from 1 to 65535.",
      schemas: "List 1 to 20 schemas, separated by commas, each at most 63 characters.",
    });
  });

  test("a host's own problem is said as the contract says it", () => {
    const { errors } = connectionOf(draft({ host: `${"h".repeat(250)}.com` }));
    assert.deepEqual(errors, { host: "Host must be at most 253 characters" });
  });

  test("a port that isn't a number, and a blank user, are refused", () => {
    const { errors } = connectionOf(draft({ port: "abc", username: "  " }));
    assert.equal(errors?.port, "The port is a number from 1 to 65535.");
    assert.equal(errors?.username, "Enter the user, at most 63 characters.");
  });

  test("a test needs no name; saving does", () => {
    assert.equal(connectionOf(draft({ name: " " })).errors, null);
    const named = namedConnectionOf(draft({ name: " " }));
    assert.equal(named.connection, null);
    assert.deepEqual(named.errors, {
      name: "Give the connection a name, at most 80 characters.",
    });
    assert.equal(namedConnectionOf(draft({ name: " Production " })).connection?.name, "Production");
  });
});
