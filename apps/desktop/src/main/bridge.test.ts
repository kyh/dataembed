import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BridgeRefusedError } from "@repo/bridge/client";

import { refusalMessage } from "../relay/serve.ts";
import { claimMessage, stateOf } from "./bridge.ts";

const pairing = {
  bridge: { id: "b1", name: "Kim's Mac" },
  bypass: null,
  token: "deb_secret",
  url: "https://www.dataembed.com",
  workspace: { name: "Acme", slug: "acme" },
};

describe("the Mac app's bridge", () => {
  test("shows the pairing it relays, and how many tunnels it holds", () => {
    assert.deepEqual(stateOf(pairing, { kind: "running", tunnels: 2 }), {
      bridge: "b1",
      name: "Kim's Mac",
      status: "running",
      tunnels: 2,
      workspace: "Acme",
    });
    assert.deepEqual(stateOf(pairing, { kind: "reconnecting", message: "offline" }), {
      bridge: "b1",
      message: "offline",
      name: "Kim's Mac",
      status: "reconnecting",
    });
  });

  test("a refused poll says the pairing was revoked, or the app is too old", () => {
    assert.match(refusalMessage(new BridgeRefusedError(401, "no")), /revoked/v);
    assert.match(refusalMessage(new BridgeRefusedError(403, "no")), /revoked/v);
    assert.equal(refusalMessage(new BridgeRefusedError(426, "Update the app.")), "Update the app.");
  });

  test("a refused claim is a bad code, unless the server asks for a newer app", () => {
    assert.match(claimMessage(new BridgeRefusedError(400, "Bad")), /isn't valid or has expired/v);
    assert.equal(claimMessage(new BridgeRefusedError(426, "Update the app.")), "Update the app.");
    assert.equal(claimMessage(new Error("offline")), "offline");
  });
});
