import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, test } from "node:test";

import { BridgeRefusedError } from "@repo/bridge/client";
import type { Pairing } from "@repo/bridge/config";
import type { RelayLog, RelayOptions } from "@repo/bridge/relay";
import { z } from "zod";

import { nothingSchema, RELAY_METHODS, relayStatusSchema } from "./protocol.ts";
import type { RelayMethod } from "./protocol.ts";
import { createPeer } from "./rpc.ts";
import type { Peer } from "./rpc.ts";
import { serveRelay } from "./serve.ts";

const pairing = {
  bridge: { id: "b1", name: "Kim's Mac" },
  bypass: null,
  token: "deb_secret",
  url: "https://www.dataembed.com",
  workspace: { name: "Acme", slug: "acme" },
};

const login = { database: "shop", host: "localhost", port: 5432, user: "kim" };

type Relay = (
  pairing: Pairing,
  log: RelayLog,
  signal: AbortSignal,
  options: RelayOptions,
) => Promise<void>;

const connect = (relay: Relay) => {
  const peers = new Map<"app" | "relay", Peer<RelayMethod>>();
  const ready: boolean[] = [];

  const app = createPeer<RelayMethod>({
    failed: () => {},
    stray: () => {},
    write: (line) => {
      peers.get("relay")?.receive(line);
    },
  });

  const child = createPeer<RelayMethod>({
    failed: () => {},
    stray: () => {},
    write: (line) => {
      peers.get("app")?.receive(line);
    },
  });

  peers.set("app", app);
  peers.set("relay", child);
  app.on(RELAY_METHODS.ready, nothingSchema, () => {
    ready.push(true);
  });
  serveRelay(child, relay, () => {});

  return { app, ready };
};

describe("the relay process", () => {
  test("says it's ready, then relays a pairing, asking the app for each password", async () => {
    const kept = new Map<string, string>();
    const statuses: unknown[] = [];

    const { app, ready } = connect(async (relayed, _log, _signal, options) => {
      assert.equal(relayed.bridge.id, "b1");
      options.onStatus?.({ kind: "running", tunnels: 1 });
      await options.passwords?.keep(login, "hunter2");
      assert.equal(await options.passwords?.lookup(login), "hunter2");
    });

    app.handle(RELAY_METHODS.keep, z.object({ password: z.string() }), ({ password }) => {
      kept.set("shop", password);

      return null;
    });
    app.handle(RELAY_METHODS.lookup, z.unknown(), () => kept.get("shop") ?? null);
    app.on(RELAY_METHODS.status, relayStatusSchema, (status) => {
      statuses.push(status);
    });

    assert.deepEqual(ready, [true]);
    assert.equal(await app.request(RELAY_METHODS.relay, pairing, nothingSchema), null);
    assert.deepEqual(statuses, [{ kind: "running", tunnels: 1 }]);
  });

  test("answers a refusal worded for the person", async () => {
    const { app } = connect(async () => {
      await Promise.reject(new BridgeRefusedError(401, "no"));
    });

    await assert.rejects(app.request(RELAY_METHODS.relay, pairing, nothingSchema), /revoked/v);
  });

  test("stops the relay it runs when the app asks", async () => {
    const { app } = connect(async (_pairing, _log, signal) => {
      await once(signal, "abort");
    });

    const relaying = app.request(RELAY_METHODS.relay, pairing, nothingSchema);
    assert.equal(await app.request(RELAY_METHODS.stop, null, nothingSchema), null);
    assert.equal(await relaying, null);
  });
});
