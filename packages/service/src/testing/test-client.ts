import { randomBytes } from "node:crypto";

import { clientAddressOf } from "../auth/auth.ts";

const group = () => randomBytes(2).toString("hex");

/**
 * This test process's client address, sent with its in-process auth requests. better-auth keys
 * rate limits by client address, so requests without one would share a bucket with every other
 * suite and with the run a minute before. A /64 of its own in the IPv6 documentation range, as
 * better-auth counts IPv6 clients by /64.
 */
export const TEST_CLIENT_IP = `2001:db8:${group()}:${group()}::1`;

/** `init` as this process's client sends it. */
export const fromTestClient = (init?: ConstructorParameters<typeof Headers>[0]) => {
  const headers = new Headers(init);
  headers.set("x-forwarded-for", TEST_CLIENT_IP);

  return headers;
};

/** The address better-auth keys this process's rate limits by. */
export const testClientAddress = () => {
  const address = clientAddressOf(fromTestClient());

  if (address === null) {
    throw new Error("The test client's address isn't read: is x-forwarded-for trusted?");
  }

  return address;
};
