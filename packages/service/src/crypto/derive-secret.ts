import { hkdfSync } from "node:crypto";

import { env } from "../env.ts";

/** Each purpose gets an independent key, so a leak of one reveals nothing about another. */
export const hkdfSecret = (rootSecret: string, purpose: string) =>
  Buffer.from(hkdfSync("sha256", rootSecret, Buffer.alloc(0), `dataembed/${purpose}/v1`, 32));

export const deriveSecret = (purpose: string) => {
  const rootSecret = env.BETTER_AUTH_SECRET;

  if (rootSecret === undefined || rootSecret === "") {
    throw new Error(`BETTER_AUTH_SECRET is not set, so no "${purpose}" secret can be derived.`);
  }

  return hkdfSecret(rootSecret, purpose);
};
