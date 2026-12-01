import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  connectionInput,
  connectionOfStored,
  postgresConnection,
  postgresUrlOf,
  storedPartsOf,
} from "./postgres-connection.ts";

const base = { database: "crm", host: "db.example.com", username: "reader" };

const pem = (body: string) => `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;

const CERTIFICATE = pem("MIIBszCCAVmgAwIBAgIUQ2E5\nZm9vYmFyYmF6cXV4+/0=");

const messagesOf = (input: Readonly<Record<string, string>>) => {
  const parsed = postgresConnection.safeParse({ ...base, ...input });

  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe("postgresConnection", () => {
  test("defaults to verify-full on port 5432 with the system CAs", () => {
    assert.deepEqual(postgresConnection.parse(base), {
      ...base,
      ca: null,
      port: 5432,
      sslMode: "verify-full",
    });
  });

  test("refuses the old require mode, naming verify-full and ca", () => {
    const [message] = messagesOf({ sslMode: "require" });
    assert.match(message ?? "", /verify-full/u);
    assert.match(message ?? "", /\bca\b/u);
    assert.equal(postgresConnection.parse({ ...base, sslMode: "disable" }).sslMode, "disable");
  });

  test("takes a PEM CA, one certificate or a chain, and refuses anything else", () => {
    assert.equal(postgresConnection.parse({ ...base, ca: ` ${CERTIFICATE}\n` }).ca, CERTIFICATE);
    const chain = `${CERTIFICATE}\n\n${pem("QUJDRA==")}`;
    assert.equal(postgresConnection.parse({ ...base, ca: chain }).ca, chain);

    for (const ca of [
      "not a certificate",
      pem("not base64!"),
      `${CERTIFICATE}\ntrailing text`,
      "-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----",
    ]) {
      assert.match(messagesOf({ ca }).join(","), /PEM certificates/u, ca);
    }

    assert.notDeepEqual(messagesOf({ ca: pem("A".repeat(262_144)) }), []);
  });

  test("the host is a bare name or address, its port given apart", () => {
    assert.deepEqual(messagesOf({ host: "db.example.com:5432" }), [
      "Put the port in the port field, not the host",
    ]);
    assert.deepEqual(messagesOf({ host: "admin@db.example.com" }), [
      "Host must be a bare host name or IP address",
    ]);
    assert.deepEqual(messagesOf({ host: "  " }), ["Host is required"]);
    assert.deepEqual(messagesOf({ host: "2001:db8::1" }), []);
  });

  test("the settings never keep a password; the input requires one", () => {
    const parsed = postgresConnection.parse({ ...base, password: "secret" });
    assert.equal("password" in parsed, false);
    assert.equal(connectionInput.safeParse(base).success, false);
    assert.equal(connectionInput.parse({ ...base, password: "secret" }).password, "secret");
  });

  test("every connection as data_sources.connection has stored it still parses", () => {
    const stored = [
      {
        ca: null,
        database: "crm",
        host: "db.example.com",
        port: 5432,
        sslMode: "verify-full",
        username: "dataembed_reader",
      },
      {
        ca: "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ2E=\n-----END CERTIFICATE-----",
        database: "analytics",
        host: "10.0.0.12",
        port: 6543,
        sslMode: "verify-full",
        username: "reader",
      },
      {
        ca: null,
        database: "dev",
        host: "localhost",
        port: 5432,
        sslMode: "disable",
        username: "postgres",
      },
    ];

    for (const row of stored) {
      assert.deepEqual(connectionOfStored(row), row);
    }
  });

  test("the stored parts keep the credentials out of the settings", () => {
    const { connection, credentials } = storedPartsOf(
      connectionInput.parse({ ...base, password: "secret" }),
    );

    assert.deepEqual(connection, { ...base, ca: null, port: 5432, sslMode: "verify-full" });
    assert.deepEqual(credentials, { password: "secret" });
  });
});

test("a found database's URL brackets an IPv6 address, and leaves out what isn't known", () => {
  const found = { database: "crm", port: 5432, user: "kim" };

  assert.equal(postgresUrlOf({ ...found, host: "::1" }), "postgres://kim@[::1]:5432/crm");
  assert.equal(
    postgresUrlOf({ ...found, host: "fd7a:115c:a1e0::1" }),
    "postgres://kim@[fd7a:115c:a1e0::1]:5432/crm",
  );
  assert.equal(postgresUrlOf({ ...found, host: "[::1]" }), "postgres://kim@[::1]:5432/crm");
  assert.equal(
    postgresUrlOf({ database: null, host: "localhost", port: 5433, user: null }),
    "postgres://localhost:5433",
  );
  assert.equal(
    postgresUrlOf({ database: "my db", host: "127.0.0.1", port: 5432, user: "a@b" }),
    "postgres://a%40b@127.0.0.1:5432/my%20db",
  );
  assert.equal(new URL(postgresUrlOf({ ...found, host: "::1" })).hostname, "[::1]");
});
