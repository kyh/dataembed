import { hkdfSync } from "node:crypto";

import { env } from "../env";

/** A purpose names what a derived secret is for; it becomes the HKDF `info`. */
const PURPOSE_PATTERN = /^[a-z][a-z0-9-]{0,62}$/u;

const DEFAULT_LENGTH = 32;

/** Thrown when a secret is needed but the deployment has none configured. */
export class MissingSecretError extends Error {
  override name = "MissingSecretError";
}

/**
 * HKDF-SHA256 of `rootSecret` with info `dataembed/<purpose>/v1`. Each purpose gets an
 * independent key, so a leak of one (say an agent-token key) reveals nothing about another.
 */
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

/**
 * Derives a purpose-bound 32-byte secret from `BETTER_AUTH_SECRET`. Known purposes:
 * `data-encryption` (fallback key for the secret box), `agent-token` (copilot bearer tokens),
 * `run-engine` (run continuation tokens).
 *
 * @example deriveSecret("agent-token") // 32-byte Buffer, stable for a given BETTER_AUTH_SECRET
 */
export const deriveSecret = (purpose: string) => {
  const rootSecret = env.BETTER_AUTH_SECRET;
  if (!rootSecret) {
    throw new MissingSecretError(
      `BETTER_AUTH_SECRET is not set, so no "${purpose}" secret can be derived.`,
    );
  }
  return hkdfSecret(rootSecret, purpose);
};
