import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { BridgeCloseCode } from "@repo/contract/bridge/bridge-protocol";
import { BRIDGE_CLOSE_CODES, bridgeClose } from "@repo/contract/bridge/bridge-protocol";
import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";

import { connectionKindOf } from "../postgres/errors.ts";
import type { BridgeRoute } from "./bridge-session.ts";
import { closeError } from "./close-error.ts";

const SOURCE_ID = "00000000-0000-4000-8000-0000000000d1";

const route = {
  bridge: { id: "00000000-0000-4000-8000-0000000000b1", workspaceId: "w" },
  computer: "Kim's MacBook",
  refusal: async () => await Promise.resolve(null),
  source: "Warehouse",
  sourceId: SOURCE_ID,
  target: { host: "localhost", port: 5432 },
} satisfies BridgeRoute;

const KINDS = {
  AUTH: "needs_password",
  BLOCKED: "blocked_host",
  ERROR: "unknown",
  IDLE: "unknown",
  LOST: "unknown",
  NEEDS_SECRETS: "needs_password",
  STOPPED: "bridge_offline",
  TLS: "tls",
} satisfies Record<BridgeCloseCode, ConnectionErrorKind>;

describe("why a bridge closed a tunnel", () => {
  test("each of the bridge's own codes reads as its kind", () => {
    for (const code of BRIDGE_CLOSE_CODES) {
      assert.equal(
        connectionKindOf(closeError(route, bridgeClose(code, "why"))),
        KINDS[code],
        code,
      );
    }
  });

  test("a missing or refused password asks for it, for the source", () => {
    const missing = closeError(route, bridgeClose("NEEDS_SECRETS", "none"));
    const refused = closeError(route, bridgeClose("AUTH", 'role "kim" does not exist'));

    assert.equal(missing.askingSourceId, SOURCE_ID);
    assert.equal(refused.askingSourceId, SOURCE_ID);
    assert.match(missing.message, /has no password for localhost:5432/u);
    assert.match(
      refused.message,
      /^Warehouse is on Kim's MacBook, whose database refused the password kept there for localhost:5432 \(role "kim" does not exist\)/u,
    );
  });

  test("a socket's code reads as a direct connection's does", () => {
    const kinds = Object.fromEntries(
      [
        "ECONNREFUSED",
        "CONNECTION_CLOSED",
        "CONNECT_TIMEOUT",
        "ABORT_ERR",
        "CERT_NOT_YET_VALID",
        "EWHATEVER",
      ].map((code) => [code, connectionKindOf(closeError(route, { code, message: "m" }))]),
    );

    assert.deepEqual(kinds, {
      ABORT_ERR: "timeout",
      CERT_NOT_YET_VALID: "tls",
      CONNECTION_CLOSED: "unreachable",
      CONNECT_TIMEOUT: "timeout",
      ECONNREFUSED: "unreachable",
      EWHATEVER: "unknown",
    });

    assert.match(
      closeError(route, { code: "ECONNREFUSED", message: "m" }).message,
      /couldn't reach localhost:5432 there \(ECONNREFUSED\)/u,
    );
  });

  test("a plain close reads as unreachable", () => {
    assert.equal(connectionKindOf(closeError(route, null)), "unreachable");
  });
});
