import { randomBytes } from "node:crypto";

import { clientAddressOf } from "../auth/auth.ts";

const group = () => randomBytes(2).toString("hex");

/** A client address of its own, for a test that plays several clients. */
export const newClientIp = () => `2001:db8:${group()}:${group()}::1`;

/**
 * This test process's client address, sent with its in-process requests. Rate limits are keyed
 * by client address (better-auth's and the app's own, through `clientAddressOf`), so requests
 * without one would share a bucket with every other suite and with the run a minute before. A /64 of its own in the IPv6 documentation range, as
 * better-auth counts IPv6 clients by /64.
 */
export const TEST_CLIENT_IP = newClientIp();

/** `init` as this process's client sends it. */
export const fromTestClient = (init?: ConstructorParameters<typeof Headers>[0]) => {
  const headers = new Headers(init);
  headers.set("x-forwarded-for", TEST_CLIENT_IP);

  return headers;
};

/** The address rate limits key `ip`'s requests by: better-auth's and the app's own alike. */
export const testClientAddress = (ip = TEST_CLIENT_IP) => {
  const address = clientAddressOf(new Headers({ "x-forwarded-for": ip }));

  if (address === null) {
    throw new Error("The test client's address isn't read: is x-forwarded-for trusted?");
  }

  return address;
};
