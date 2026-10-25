/**
 * AES-256-GCM envelopes for credentials we must be able to read back (data-source passwords,
 * plugin secrets, BYO model keys). An envelope is `v1.<kid>.<iv>.<tag>.<ciphertext>`, each part
 * base64url. The caller binds it to where it is stored with additional authenticated data
 * (e.g. `${organizationId}:data_source:${id}`), so a ciphertext copied into another row or
 * workspace fails to open.
 *
 * Key: `DATA_ENCRYPTION_KEY` (32 bytes, base64) when set, else HKDF(BETTER_AUTH_SECRET). Both are
 * kept in the key ring and `kid` names the one that sealed an envelope, so setting
 * `DATA_ENCRYPTION_KEY` later still opens envelopes sealed with the derived key.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { env } from "../env";
import { hkdfSecret } from "./derive-secret";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BASE64URL = /^[A-Za-z0-9_-]*$/u;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/u;

/** Thrown for a missing or malformed key, or an envelope that does not open. */
export class SecretBoxError extends Error {
  override name = "SecretBoxError";
}

export interface SecretBox {
  /** Decrypts an envelope sealed with the same `aad`; throws `SecretBoxError` otherwise. */
  open: (envelope: string, aad: string) => string;
  seal: (plaintext: string, aad: string) => string;
}

export interface SecretBoxKeys {
  /** `BETTER_AUTH_SECRET`; the fallback key is derived from it. */
  authSecret: string | undefined;
  /** `DATA_ENCRYPTION_KEY`: 32 bytes, base64. Preferred for sealing when set. */
  dataEncryptionKey: string | undefined;
}

interface KeyEntry {
  id: string;
  key: Buffer;
}

const keyId = (key: Buffer) =>
  createHash("sha256").update("dataembed/kid").update(key).digest("base64url").slice(0, 8);

const parseExplicitKey = (encoded: string) => {
  const trimmed = encoded.trim();
  const key = BASE64.test(trimmed) ? Buffer.from(trimmed, "base64") : Buffer.alloc(0);
  if (key.length !== KEY_BYTES) {
    throw new SecretBoxError(
      "DATA_ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32).",
    );
  }
  return key;
};

const buildKeyRing = (keys: SecretBoxKeys) => {
  const ring: KeyEntry[] = [];
  if (keys.dataEncryptionKey) {
    const key = parseExplicitKey(keys.dataEncryptionKey);
    ring.push({ id: keyId(key), key });
  }
  if (keys.authSecret) {
    const key = hkdfSecret(keys.authSecret, "data-encryption", KEY_BYTES);
    ring.push({ id: keyId(key), key });
  }
  return ring;
};

const decodePart = (part: string) => {
  if (!BASE64URL.test(part)) {
    throw new SecretBoxError("Malformed secret envelope.");
  }
  return Buffer.from(part, "base64url");
};

const requireAad = (aad: string) => {
  if (aad.length === 0) {
    throw new SecretBoxError("Additional authenticated data is required.");
  }
  return Buffer.from(aad, "utf-8");
};

/** Builds a secret box over explicit key material (tests, key rotation tooling). */
export const createSecretBox = (keys: SecretBoxKeys): SecretBox => {
  const ring = buildKeyRing(keys);
  const [primary] = ring;
  if (!primary) {
    throw new SecretBoxError(
      "No encryption key: set DATA_ENCRYPTION_KEY (preferred) or BETTER_AUTH_SECRET.",
    );
  }

  const seal = (plaintext: string, aad: string) => {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, primary.key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(requireAad(aad));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
    return [
      VERSION,
      primary.id,
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(".");
  };

  const open = (envelope: string, aad: string) => {
    const parts = envelope.split(".");
    const [version, id, ivPart, tagPart, ciphertextPart] = parts;
    if (
      parts.length !== 5 ||
      version !== VERSION ||
      id === undefined ||
      ivPart === undefined ||
      tagPart === undefined ||
      ciphertextPart === undefined
    ) {
      throw new SecretBoxError("Malformed secret envelope.");
    }
    const entry = ring.find((candidate) => candidate.id === id);
    if (!entry) {
      throw new SecretBoxError(
        "This secret was sealed with an encryption key that is no longer configured.",
      );
    }
    const iv = decodePart(ivPart);
    const tag = decodePart(tagPart);
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new SecretBoxError("Malformed secret envelope.");
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, entry.key, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(requireAad(aad));
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(decodePart(ciphertextPart)),
        decipher.final(),
      ]).toString("utf-8");
    } catch (error) {
      if (error instanceof SecretBoxError) {
        throw error;
      }
      throw new SecretBoxError("The secret could not be decrypted.", { cause: error });
    }
  };

  return { open, seal };
};

let defaultBox: SecretBox | null = null;

/** The deployment's box, built on first use so a missing key only fails the features needing it. */
const getDefaultBox = () => {
  defaultBox ??= createSecretBox({
    authSecret: env.BETTER_AUTH_SECRET,
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
  });
  return defaultBox;
};

/** Encrypts `plaintext` bound to `aad` with the deployment key. */
export const sealSecret = (plaintext: string, aad: string) => getDefaultBox().seal(plaintext, aad);

/** Decrypts an envelope produced by `sealSecret` with the same `aad`. */
export const openSecret = (envelope: string, aad: string) => getDefaultBox().open(envelope, aad);
