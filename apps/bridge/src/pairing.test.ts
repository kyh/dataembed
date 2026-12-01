import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { PAIRING_SECRET_PATTERN, pairingCodeOfKey } from "@repo/contract/bridge/bridge-schema";

import { BridgeRefusedError } from "./client.ts";
import { browserCommand, newPairing, pairingLink, waitForClaim } from "./pairing.ts";

test("a pairing keeps its secret here and opens the page with its hash, which shows the same code", () => {
  const { code, key, secret } = newPairing();

  assert.match(secret, PAIRING_SECRET_PATTERN);
  assert.equal(key, createHash("sha256").update(secret).digest("hex"));
  assert.equal(code, pairingCodeOfKey(key));
  assert.notEqual(newPairing().secret, secret);

  const link = new URL(
    pairingLink({ name: "Kim's Mac", url: "https://app.example.com", workspace: undefined }, key),
  );

  assert.equal(`${link.origin}${link.pathname}`, "https://app.example.com/bridge/pair");
  assert.equal(link.searchParams.get("key"), key);
  assert.equal(link.searchParams.get("computer"), "Kim's Mac");
  assert.equal(link.searchParams.has("workspace"), false);
  assert.ok(!link.toString().includes(secret), "the secret never leaves this computer");

  const chosen = pairingLink(
    { name: "Kim's Mac", url: "https://app.example.com", workspace: "acme-a1b2c3" },
    key,
  );

  assert.equal(new URL(chosen).searchParams.get("workspace"), "acme-a1b2c3");
});

test("the link opens whole on every system, its & never read by a shell", () => {
  const link = `https://app.example.com/bridge/pair?key=${"ab".repeat(32)}&computer=Kim%27s+PC`;

  assert.deepEqual(browserCommand("win32", link), {
    args: ["url.dll,FileProtocolHandler", link],
    file: "rundll32",
  });
  assert.deepEqual(browserCommand("darwin", link), { args: [link], file: "open" });
  assert.deepEqual(browserCommand("linux", link), { args: [link], file: "xdg-open" });

  for (const platform of ["win32", "darwin", "linux"] as const) {
    assert.equal(
      browserCommand(platform, link).args.at(-1),
      link,
      `${platform} gets it in one piece`,
    );
  }
});

test("it claims until someone confirms, and stops at once on any other refusal", async () => {
  const asked: string[] = [];

  const claimed = await waitForClaim(
    async (secret) => {
      asked.push(secret);

      if (asked.length < 3) {
        throw new BridgeRefusedError(400, "This pairing isn't confirmed.");
      }

      return await Promise.resolve("credential");
    },
    "the-secret",
    { everyMs: 1, waitMs: 60_000 },
  );

  assert.equal(claimed, "credential");
  assert.deepEqual(asked, ["the-secret", "the-secret", "the-secret"]);

  await assert.rejects(
    waitForClaim(
      () => {
        throw new BridgeRefusedError(426, "update it");
      },
      "s",
      { everyMs: 1, waitMs: 60_000 },
    ),
    /update it/u,
  );

  await assert.rejects(
    waitForClaim(
      () => {
        throw new BridgeRefusedError(400, "not yet");
      },
      "s",
      { everyMs: 1, waitMs: 0 },
    ),
    /run pnpm bridge again/u,
  );
});
