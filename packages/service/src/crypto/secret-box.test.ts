import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, test } from "node:test";

import { symmetricEncrypt } from "better-auth/crypto";

import { hkdfSecret } from "./derive-secret";
import { createSecretBox, SecretBoxError } from "./secret-box";

const newKey = () => randomBytes(32).toString("base64");
const explicitKey = newKey();
const authSecret = "test-auth-secret-with-enough-entropy";
const aad = "org_1:data_source:00000000-0000-4000-8000-000000000001";

const boxOf = (dataEncryptionKey: string) =>
  createSecretBox({ authSecret: undefined, dataEncryptionKey });

const part = (bytes: number) => randomBytes(bytes).toString("base64url");

const oldEnvelope = ["v1", part(6), part(12), part(16), part(24)].join(".");

describe("secret box", () => {
  const box = boxOf(explicitKey);

  test("round-trips text, including empty and non-ASCII", async () => {
    for (const plaintext of ["hunter2", "", "pässwörd 🔑", "x".repeat(5000)]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      assert.equal(await box.open(await box.seal(plaintext, aad), aad), plaintext);
    }
  });

  test("seals in better-auth's versioned envelope, never the same twice", async () => {
    const first = await box.seal("same", aad);
    assert.match(first, /^\$ba\$1\$[\da-f]+$/u);
    assert.notEqual(first, await box.seal("same", aad));
  });

  test("rejects a tampered ciphertext", async () => {
    const envelope = await box.seal("secret value", aad);
    const flipped = envelope.at(-1) === "0" ? "1" : "0";
    await assert.rejects(box.open(`${envelope.slice(0, -1)}${flipped}`, aad), SecretBoxError);
  });

  test("opens only where it was sealed", async () => {
    const envelope = await box.seal("secret value", aad);
    await assert.rejects(box.open(envelope, `${aad}x`), SecretBoxError);
    await assert.rejects(box.open(envelope, "org_2:data_source:other"), SecretBoxError);
  });

  test("requires additional authenticated data", async () => {
    await assert.rejects(box.seal("x", ""), SecretBoxError);
    await assert.rejects(box.open(await box.seal("x", aad), ""), SecretBoxError);
  });

  test("refuses the old format, unknown envelopes and payloads it didn't seal", async () => {
    const notOurs = await symmetricEncrypt({
      data: "a bare token",
      key: { currentVersion: 1, keys: new Map([[1, explicitKey]]) },
    });

    for (const envelope of [oldEnvelope, "", "$ba$1$zz", "$ba$x$00", "deadbeef", notOurs]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assert.rejects(box.open(envelope, aad), SecretBoxError, envelope);
    }
  });

  test("falls back to a key derived from BETTER_AUTH_SECRET", async () => {
    const derived = createSecretBox({ authSecret, dataEncryptionKey: undefined });
    assert.equal(await derived.open(await derived.seal("pw", aad), aad), "pw");
  });

  test("with DATA_ENCRYPTION_KEY set, it is the only key: the derived one opens nothing", async () => {
    const derived = createSecretBox({ authSecret, dataEncryptionKey: undefined });
    const both = createSecretBox({ authSecret, dataEncryptionKey: explicitKey });
    await assert.rejects(both.open(await derived.seal("before", aad), aad), SecretBoxError);
    const fresh = await both.seal("fresh", aad);
    assert.equal(await box.open(fresh, aad), "fresh", "the auth secret plays no part");
    await assert.rejects(derived.open(fresh, aad), SecretBoxError);
  });

  test("rotates: the first version seals, the rest still open, a retired one opens nothing", async () => {
    const newer = newKey();
    const before = await box.seal("before", aad);
    const rotated = boxOf(`2:${newer}, 1:${explicitKey}`);
    assert.equal(await rotated.open(before, aad), "before");
    const after = await rotated.seal("after", aad);
    assert.match(after, /^\$ba\$2\$/u);
    await assert.rejects(box.open(after, aad), SecretBoxError);
    const retired = boxOf(`2:${newer}`);
    assert.equal(await retired.open(after, aad), "after");
    await assert.rejects(retired.open(before, aad), SecretBoxError);
  });

  test("rejects a missing or malformed key", () => {
    assert.throws(
      () => createSecretBox({ authSecret: undefined, dataEncryptionKey: undefined }),
      SecretBoxError,
    );

    for (const malformed of [
      "too-short",
      randomBytes(16).toString("base64"),
      `2:${newKey()},2:${newKey()}`,
      `x:${newKey()}`,
      `2:${newKey()},${newKey()}`,
      `2:${newKey()},1:too-short`,
    ]) {
      assert.throws(() => boxOf(malformed), /32 random bytes/u, malformed);
    }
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
  });
});
