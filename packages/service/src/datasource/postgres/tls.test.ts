// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ConnectionInput } from "@repo/contract/data-source/postgres-connection";
import { connectionInput } from "@repo/contract/data-source/postgres-connection";

import { customerDatabaseUrl, customerEndpoint } from "../../testing/customer-database";
import { dbSuiteSkip } from "../../testing/db-suite";
import { targetOf } from "../../testing/pg-proxy";
import type { TlsServer } from "../../testing/tls-server";
import { OTHER_CA, startTlsServer, TEST_CA } from "../../testing/tls-server";
import { testConnectionDetails } from "./open";

/**
 * TLS against a real handshake: the test database behind a TLS-only front (`testing/tls-server`)
 * whose certificate a test CA signed. `verify-full` with that CA connects (by name and by IP); with
 * another CA, or the system's, it fails as `tls`; and `require` (encrypted but unverified) isn't
 * a mode anymore.
 */
describe("TLS to a connected database", { skip: dbSuiteSkip }, () => {
  let server: TlsServer;

  before(async () => {
    server = await startTlsServer(targetOf(customerDatabaseUrl()));
  });

  after(() => server.close());

  const connectionTo = (settings: Partial<ConnectionInput>): ConnectionInput => {
    const endpoint = customerEndpoint();
    return {
      ...endpoint,
      ca: TEST_CA,
      host: "localhost",
      port: server.port,
      sslMode: "verify-full",
      ...settings,
    };
  };

  const tested = (settings: Partial<ConnectionInput>) =>
    testConnectionDetails({
      accessMode: "read_only",
      connection: connectionTo(settings),
      schemas: ["public"],
    });

  test("verify-full with the server's CA connects, by host name and by IP", async () => {
    const byName = await tested({});
    assert.ok(byName.ok, JSON.stringify(byName));
    assert.match(byName.server, /^PostgreSQL /u);
    const byIp = await tested({ host: "127.0.0.1" });
    assert.ok(byIp.ok, JSON.stringify(byIp));
  });

  test("verify-full with another CA, or the system's, fails as tls", async () => {
    for (const ca of [OTHER_CA, null]) {
      const result = await tested({ ca });
      assert.equal(result.ok ? "connected" : result.kind, "tls", ca ?? "system CAs");
    }
  });

  test("require is refused, naming what to use instead", () => {
    const parsed = connectionInput.safeParse({ ...connectionTo({}), sslMode: "require" });
    assert.equal(parsed.success, false);
    assert.match(parsed.error?.message ?? "", /verify-full.*ca/su);
  });
});
