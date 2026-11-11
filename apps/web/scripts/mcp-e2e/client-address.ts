/**
 * The run's own client address. Without `AUTH_CLIENT_IP_HEADER` or `AUTH_TRUSTED_PROXIES` the auth
 * rate limits key on the `X-Forwarded-For` a request carries, so every request of the run carries
 * a random one: its sign-ups (5 a minute) and OAuth registrations (10 an hour) count apart from
 * every other run's against the same server.
 */
import { randomInt } from "node:crypto";

export const CLIENT_ADDRESS = `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;

/** `fetch` from the run's address. */
export const e2eFetch: typeof fetch = (input, init) => {
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  headers.set("x-forwarded-for", CLIENT_ADDRESS);
  return fetch(input, { ...init, headers });
};
