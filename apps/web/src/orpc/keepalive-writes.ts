/*
 * Writes that outlive their page: a call its page leaves behind (a reload, a closed tab) dies with
 * the page unless it was sent with `keepalive`, and a save the person already clicked is lost.
 * Reads aren't sent that way: nobody is left to hear their answer.
 *
 * `keepalive` has a quota, on what a page's unfinished keepalive fetches carry together. Past it
 * the browser refuses the fetch with the same TypeError as a failed network, which can't be retried
 * safely: a failed network may have delivered the write. So a call that wouldn't fit goes without
 * `keepalive`: it works, and only leaving the page while it's on its way can cost it.
 */
import { z } from "zod";

import { accessAt } from "@repo/contract";
import type { CallContext } from "@repo/contract";

/** The Fetch standard's limit on the bodies of a page's unfinished keepalive fetches, together. */
export const KEEPALIVE_QUOTA_BYTES = 64 * 1024;

type Send = (url: string, init: RequestInit) => Promise<Response>;

const textBody = z.string();

/** What `body` weighs against the quota: only text has a size to tell, and a stream can't go. */
const bytesOf = (body: RequestInit["body"]) => {
  const text = textBody.safeParse(body);
  return text.success ? new TextEncoder().encode(text.data).byteLength : Number.POSITIVE_INFINITY;
};

/**
 * The link's `fetch`, for one page: it sends the call of the procedure at `path` with `keepalive`
 * when the contract declares it a write, the call doesn't say it dies with its page and it fits
 * what's left of the quota.
 */
export const createCallFetch = (send: Send = (url, init) => globalThis.fetch(url, init)) => {
  let inFlightBytes = 0;

  return async (
    url: string,
    init: RequestInit,
    path: readonly string[],
    { diesWithPage = false }: CallContext = {},
  ) => {
    const bytes = bytesOf(init.body);
    if (
      diesWithPage ||
      accessAt(path)?.kind !== "write" ||
      inFlightBytes + bytes > KEEPALIVE_QUOTA_BYTES
    ) {
      return send(url, init);
    }
    inFlightBytes += bytes;
    try {
      const response = await send(url, { ...init, keepalive: true });
      // `fetch` resolves on the headers, but the browser counts the call until its whole answer is
      // in: given back any sooner, the next write of a burst would be refused. The link reads the
      // whole answer before its call resolves, so waiting here costs it nothing.
      const answer = await response.arrayBuffer();
      // No new response can take a bodiless answer's status (a redirect's 0), and reading one leaves
      // it readable. Any other is spent now, so it needs a copy, and a copy of nothing has no body:
      // a browser gives a 204 an empty stream, and no new response can hold even that at its status.
      if (response.body === null) {
        return response;
      }
      return new Response(answer.byteLength === 0 ? null : answer, response);
    } finally {
      inFlightBytes -= bytes;
    }
  };
};
