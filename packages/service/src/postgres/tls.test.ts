import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ConnectionInput } from "@repo/contract/data-source/postgres-connection";
import { runInOrder } from "@repo/contract/run-in-order";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { targetOf } from "../testing/pg-proxy.ts";
import {
  closeSourceAdmin,
  grantSource,
  sourceDatabaseUrl,
  sourceLogin,
} from "../testing/source-database.ts";
import type { TlsServer } from "../testing/tls-server.ts";
import { OTHER_CA, startTlsServer, TEST_CA } from "../testing/tls-server.ts";
import { testConnectionDetails } from "./open.ts";

describe("TLS to a connected database", { skip: dbSuiteSkip }, () => {
  let server: TlsServer;

  before(async () => {
    server = await startTlsServer(targetOf(sourceDatabaseUrl()));
    await grantSource([]);
  });

  after(async () => {
    await server.close();
    await closeSourceAdmin();
  });

  const connectionTo = (settings: Partial<ConnectionInput>) => {
    const endpoint = sourceLogin();

    return {
      ...endpoint,
      ca: TEST_CA,
      host: "localhost",
      port: server.port,
      sslMode: "verify-full",
      ...settings,
    } satisfies ConnectionInput;
  };

  const tested = async (settings: Partial<ConnectionInput>) =>
    await testConnectionDetails(
      {
        accessMode: "read_only",
        connection: connectionTo(settings),
        schemas: ["public"],
      },
      null,
    );

  test("verify-full with the server's CA connects, by host name and by IP", async () => {
    const byName = await tested({});
    assert.ok(byName.ok, JSON.stringify(byName));
    assert.match(byName.server, /^PostgreSQL /u);
    const byIp = await tested({ host: "127.0.0.1" });
    assert.ok(byIp.ok, JSON.stringify(byIp));
  });

  test("verify-full with another CA, or the system's, fails as tls", async () => {
    await runInOrder([OTHER_CA, null], async (ca) => {
      const result = await tested({ ca });
      assert.equal(result.ok ? "connected" : result.kind, "tls", ca ?? "system CAs");
    });
  });
});
