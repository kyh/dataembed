import type { Sealed } from "@repo/db/sealed";
import type { SecretConfig } from "better-auth/crypto";
import { parseEnvelope, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { z } from "zod";

import { env } from "../env.ts";
import { hkdfSecret } from "./derive-secret.ts";

const KEY_BYTES = 32;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/u;
const VERSIONED_KEY = /^(?<version>\d+):(?<key>.*)$/u;

const KEY_PROBLEM =
  "DATA_ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32), or such keys by version to rotate them (2:<new>,1:<old>).";

const sealedSchema = z.object({ aad: z.string(), value: z.string() });

export class SecretBoxError extends Error {
  override name = "SecretBoxError";
}

interface SecretBox {
  open: (envelope: string, aad: string) => Promise<string>;
  seal: (plaintext: string, aad: string) => Promise<Sealed>;
}

interface SecretBoxKeys {
  authSecret: string | undefined;
  dataEncryptionKey: string | undefined;
}

const parseKey = (encoded: string) => {
  const key = encoded.trim();

  if (!BASE64.test(key) || Buffer.from(key, "base64").length !== KEY_BYTES) {
    throw new SecretBoxError(KEY_PROBLEM);
  }

  return key;
};

const versionedKey = (entry: string) => {
  const { key, version } = VERSIONED_KEY.exec(entry.trim())?.groups ?? {};

  if (key === undefined || version === undefined) {
    throw new SecretBoxError(KEY_PROBLEM);
  }

  return [Number(version), parseKey(key)] satisfies [number, string];
};

const explicitKeys = (value: string) => {
  const entries = (value.includes(":") ? value.split(",") : [`1:${value}`]).map(versionedKey);
  const [current] = entries;
  const keys = new Map(entries);

  if (current === undefined || keys.size !== entries.length) {
    throw new SecretBoxError(KEY_PROBLEM);
  }

  return { currentVersion: current[0], keys };
};

const keysOf = ({ authSecret, dataEncryptionKey }: SecretBoxKeys) => {
  if (dataEncryptionKey !== undefined && dataEncryptionKey !== "") {
    return explicitKeys(dataEncryptionKey);
  }

  if (authSecret === undefined || authSecret === "") {
    throw new SecretBoxError(
      "No encryption key: set DATA_ENCRYPTION_KEY (preferred) or BETTER_AUTH_SECRET.",
    );
  }

  const derived = hkdfSecret(authSecret, "data-encryption").toString("base64");

  return { currentVersion: 1, keys: new Map([[1, derived]]) } satisfies SecretConfig;
};

const requireAad = (aad: string) => {
  if (aad.length === 0) {
    throw new SecretBoxError("Additional authenticated data is required.");
  }

  return aad;
};

const decrypt = async (envelope: string, key: SecretConfig) => {
  try {
    return await symmetricDecrypt({ data: envelope, key });
  } catch (error) {
    throw new SecretBoxError(
      "The secret could not be decrypted: its key or format is no longer configured.",
      { cause: error },
    );
  }
};

const isSealed = (envelope: string): envelope is Sealed => parseEnvelope(envelope) !== null;

const sealedIn = (text: string) => {
  try {
    return sealedSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
};

export const createSecretBox = (keys: SecretBoxKeys) => {
  const key = keysOf(keys);

  return {
    open: async (envelope, aad) => {
      const sealed = sealedIn(await decrypt(envelope, key));

      if (sealed?.aad !== requireAad(aad)) {
        throw new SecretBoxError("This secret was sealed for another place.");
      }

      return sealed.value;
    },
    seal: async (plaintext, aad) => {
      const envelope = await symmetricEncrypt({
        data: JSON.stringify({ aad: requireAad(aad), value: plaintext }),
        key,
      });

      if (!isSealed(envelope)) {
        throw new SecretBoxError("The secret was sealed without its key's version.");
      }

      return envelope;
    },
  } satisfies SecretBox;
};

let defaultBox: SecretBox | null = null;

const getDefaultBox = () => {
  defaultBox ??= createSecretBox({
    authSecret: env.BETTER_AUTH_SECRET,
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
  });

  return defaultBox;
};

/** Async throughout, so a missing or malformed key rejects rather than throwing at the call. */
export const sealSecret = async (plaintext: string, aad: string) =>
  await getDefaultBox().seal(plaintext, aad);

export const openSecret = async (envelope: Sealed, aad: string) =>
  await getDefaultBox().open(envelope, aad);
