import { randomInt } from "node:crypto";

export const CLIENT_ADDRESS = `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;

/** `fetch` from the run's address. */
export const e2eFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );

  headers.set("x-forwarded-for", CLIENT_ADDRESS);

  return await fetch(input, { ...init, headers });
};
