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

const CA = "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ==\n-----END CERTIFICATE-----";

describe("connectionOf", () => {
  test("sends the details as the contract takes them: nested, trimmed, the port a number", () => {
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
      accessMode: "read_write",
      connection: {
        ca: null,
        database: "crm",
        host: "db.example.com",
        password: "secret",
        port: 6543,
        sslMode: "verify-full",
        username: "reader",
      },
      schemas: ["public", "sales"],
    });
  });

  test("puts what the contract refuses under the field that holds it", () => {
    const { connection, errors } = connectionOf(
      draft({ database: "d".repeat(64), host: "db.example.com:5432", port: "70000" }),
    );
    assert.equal(connection, null);
    assert.deepEqual(errors, {
      database: "Enter the database name, at most 63 characters.",
      host: "Put the port in the port field, not the host",
      port: "The port is a number from 1 to 65535.",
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

  test("a CA is sent under Verify, a blank one as none, and none at all when Off", () => {
    assert.equal(connectionOf(draft({ ca: CA })).connection?.connection.ca, CA);
    assert.equal(connectionOf(draft({ ca: "  \n " })).connection?.connection.ca, null);
    assert.equal(
      connectionOf(draft({ ca: CA, sslMode: "disable" })).connection?.connection.ca,
      null,
    );
    assert.deepEqual(connectionOf(draft({ ca: "not a certificate" })).errors, {
      ca: "Paste the CA as PEM: one or more -----BEGIN CERTIFICATE----- blocks.",
    });
  });

  test("a test needs no name; saving does, with the schemas", () => {
    assert.equal(connectionOf(draft({ name: " " })).errors, null);
    const named = namedConnectionOf(draft({ name: " " }));
    assert.equal(named.connection, null);
    assert.deepEqual(named.errors, {
      name: "Give the connection a name, at most 80 characters.",
    });
    const saved = namedConnectionOf(draft({ name: " Production ", schemas: "public, sales" }));
    assert.equal(saved.connection?.name, "Production");
    assert.deepEqual(saved.connection?.schemas, ["public", "sales"]);
    assert.deepEqual(namedConnectionOf(draft({ schemas: " " })).errors, {
      schemas: "List 1 to 20 schemas, separated by commas, each at most 63 characters.",
    });
  });
});
