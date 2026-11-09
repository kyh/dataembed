import { hkdfSync } from "node:crypto";

import { env } from "../env";

/** A purpose names what a derived secret is for; it becomes the HKDF `info`. */
const PURPOSE_PATTERN = /^[a-z][a-z0-9-]{0,62}$/u;

const DEFAULT_LENGTH = 32;

export class MissingSecretError extends Error {
  override name = "MissingSecretError";
}

/** Each purpose gets an independent key, so a leak of one reveals nothing about another. */
export const hkdfSecret = (rootSecret: string, purpose: string, length = DEFAULT_LENGTH) => {
  if (!PURPOSE_PATTERN.test(purpose)) {
    throw new Error(`Invalid secret purpose "${purpose}": use lowercase kebab-case.`);
  }
  if (rootSecret.length === 0) {
    throw new MissingSecretError("Cannot derive a secret from an empty root secret.");
  }
  return Buffer.from(
    hkdfSync("sha256", rootSecret, Buffer.alloc(0), `dataembed/${purpose}/v1`, length),
  );
};

export const deriveSecret = (purpose: string) => {
  const rootSecret = env.BETTER_AUTH_SECRET;
  if (!rootSecret) {
    throw new MissingSecretError(
      `BETTER_AUTH_SECRET is not set, so no "${purpose}" secret can be derived.`,
    );
  }
  return hkdfSecret(rootSecret, purpose);
};
