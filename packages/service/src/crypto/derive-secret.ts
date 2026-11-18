import { hkdfSync } from "node:crypto";

import { env } from "../env";

/** Each purpose gets an independent key, so a leak of one reveals nothing about another. */
export const hkdfSecret = (rootSecret: string, purpose: string, length = 32) =>
  Buffer.from(hkdfSync("sha256", rootSecret, Buffer.alloc(0), `dataembed/${purpose}/v1`, length));

export const deriveSecret = (purpose: string) => {
  const rootSecret = env.BETTER_AUTH_SECRET;

  if (!rootSecret) {
    throw new Error(`BETTER_AUTH_SECRET is not set, so no "${purpose}" secret can be derived.`);
  }

  return hkdfSecret(rootSecret, purpose);
};
