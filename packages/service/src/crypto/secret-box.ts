/**
 * AES-256-GCM envelopes for credentials we must be able to read back (data-source passwords,
 * plugin secrets, BYO model keys). An envelope is `v1.<kid>.<iv>.<tag>.<ciphertext>`, each part
 * base64url. The caller binds it to where it is stored with additional authenticated data
 * (e.g. `${organizationId}:data_source:${id}`), so a ciphertext copied into another row or
 * workspace fails to open.
 *
 * One key: `DATA_ENCRYPTION_KEY` (32 bytes, base64) when set, else HKDF(BETTER_AUTH_SECRET).
 * `kid` names the key that sealed an envelope, so one sealed with any other key (the derived one,
 * after `DATA_ENCRYPTION_KEY` was set; an old one, after it changed) is refused as sealed with a
 * key that is no longer configured, and its secret has to be entered again.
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
  /** `BETTER_AUTH_SECRET`: the key is derived from it when `dataEncryptionKey` is unset. */
  authSecret: string | undefined;
  /** `DATA_ENCRYPTION_KEY`: 32 bytes, base64. The key, when set. */
  dataEncryptionKey: string | undefined;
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

/** The one key (see the module comment), or null when neither source is set. */
const keyOf = (keys: SecretBoxKeys) => {
  if (keys.dataEncryptionKey) {
    return parseExplicitKey(keys.dataEncryptionKey);
  }
  return keys.authSecret ? hkdfSecret(keys.authSecret, "data-encryption", KEY_BYTES) : null;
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

/** Builds a secret box over explicit key material (the deployment's, tests'). */
export const createSecretBox = (keys: SecretBoxKeys): SecretBox => {
  const key = keyOf(keys);
  if (!key) {
    throw new SecretBoxError(
      "No encryption key: set DATA_ENCRYPTION_KEY (preferred) or BETTER_AUTH_SECRET.",
    );
  }
  const id = keyId(key);

  const seal = (plaintext: string, aad: string) => {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(requireAad(aad));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
    return [
      VERSION,
      id,
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(".");
  };

  const open = (envelope: string, aad: string) => {
    const parts = envelope.split(".");
    const [version, sealedWith, ivPart, tagPart, ciphertextPart] = parts;
    if (
      parts.length !== 5 ||
      version !== VERSION ||
      sealedWith === undefined ||
      ivPart === undefined ||
      tagPart === undefined ||
      ciphertextPart === undefined
    ) {
      throw new SecretBoxError("Malformed secret envelope.");
    }
    if (sealedWith !== id) {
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
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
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
