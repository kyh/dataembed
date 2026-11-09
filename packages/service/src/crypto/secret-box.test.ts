import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, test } from "node:test";

import { hkdfSecret } from "./derive-secret";
import { createSecretBox, SecretBoxError } from "./secret-box";

const explicitKey = randomBytes(32).toString("base64");
const authSecret = "test-auth-secret-with-enough-entropy";
const aad = "org_1:data_source:00000000-0000-4000-8000-000000000001";

const tamper = (envelope: string, index: number) => {
  const parts = envelope.split(".");
  const part = parts[index] ?? "";
  const bytes = Buffer.from(part, "base64url");
  bytes[0] = (bytes[0] ?? 0) === 0 ? 1 : 0;
  parts[index] = bytes.toString("base64url");
  return parts.join(".");
};

describe("secret box", () => {
  const box = createSecretBox({ authSecret: undefined, dataEncryptionKey: explicitKey });

  test("round-trips text, including empty and non-ASCII", () => {
    for (const plaintext of ["hunter2", "", "pässwörd 🔑", "x".repeat(5000)]) {
      assert.equal(box.open(box.seal(plaintext, aad), aad), plaintext);
    }
  });

  test("produces v1.<kid>.<iv>.<tag>.<ct> with a fresh IV each time", () => {
    const first = box.seal("same", aad);
    const second = box.seal("same", aad);
    assert.notEqual(first, second);
    const [version, kid, iv, tag] = first.split(".");
    assert.equal(first.split(".").length, 5);
    assert.equal(version, "v1");
    assert.equal(kid?.length, 8);
    assert.equal(Buffer.from(iv ?? "", "base64url").length, 12);
    assert.equal(Buffer.from(tag ?? "", "base64url").length, 16);
  });

  test("rejects a tampered IV, tag or ciphertext", () => {
    const envelope = box.seal("secret value", aad);
    for (const index of [2, 3, 4]) {
      assert.throws(() => box.open(tamper(envelope, index), aad), SecretBoxError);
    }
  });

  test("rejects the wrong additional authenticated data", () => {
    const envelope = box.seal("secret value", aad);
    assert.throws(() => box.open(envelope, `${aad}x`), SecretBoxError);
    assert.throws(() => box.open(envelope, "org_2:data_source:other"), SecretBoxError);
  });

  test("requires additional authenticated data", () => {
    assert.throws(() => box.seal("x", ""), SecretBoxError);
  });

  test("rejects malformed envelopes", () => {
    for (const envelope of ["", "v1.a.b.c", "v2.a.b.c.d", "v1.kid.!!.tag.ct", "v1.a.b.c.d.e"]) {
      assert.throws(() => box.open(envelope, aad), SecretBoxError);
    }
  });

  test("falls back to a key derived from BETTER_AUTH_SECRET", () => {
    const derived = createSecretBox({ authSecret, dataEncryptionKey: undefined });
    assert.equal(derived.open(derived.seal("pw", aad), aad), "pw");
  });

  test("with DATA_ENCRYPTION_KEY set, it is the only key: the derived one opens nothing", () => {
    const derived = createSecretBox({ authSecret, dataEncryptionKey: undefined });
    const both = createSecretBox({ authSecret, dataEncryptionKey: explicitKey });
    const sealedBefore = derived.seal("before the key was set", aad);
    assert.throws(() => both.open(sealedBefore, aad), /no longer configured/u);
    const fresh = both.seal("fresh", aad);
    assert.equal(box.open(fresh, aad), "fresh", "the auth secret plays no part");
    assert.throws(() => derived.open(fresh, aad), /no longer configured/u);
  });

  test("rejects a missing or malformed key", () => {
    assert.throws(
      () => createSecretBox({ authSecret: undefined, dataEncryptionKey: undefined }),
      SecretBoxError,
    );
    assert.throws(
      () => createSecretBox({ authSecret: undefined, dataEncryptionKey: "too-short" }),
      /32 random bytes/u,
    );
    assert.throws(
      () =>
        createSecretBox({
          authSecret: undefined,
          dataEncryptionKey: randomBytes(16).toString("base64"),
        }),
      /32 random bytes/u,
    );
  });
});

describe("hkdfSecret", () => {
  test("is deterministic per purpose and differs across purposes", () => {
    assert.deepEqual(hkdfSecret(authSecret, "agent-token"), hkdfSecret(authSecret, "agent-token"));
    assert.notDeepEqual(
      hkdfSecret(authSecret, "agent-token"),
      hkdfSecret(authSecret, "other-purpose"),
    );
    assert.equal(hkdfSecret(authSecret, "agent-token").length, 32);
    assert.equal(hkdfSecret(authSecret, "agent-token", 64).length, 64);
  });

  test("rejects invalid purposes and empty roots", () => {
    assert.throws(() => hkdfSecret(authSecret, "Agent Token"));
    assert.throws(() => hkdfSecret("", "agent-token"));
  });
});
