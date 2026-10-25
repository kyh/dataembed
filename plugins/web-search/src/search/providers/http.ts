import type { z } from "zod";

/** Per-call ceiling, so one slow provider can't hold a job step past its budget. */
export const PROVIDER_TIMEOUT_MS = 15_000;

/** The rejected-key message of a provider whose key is one of this plugin's secrets. */
export const pluginKeyRejected = (label: string) =>
  `${label} rejected the API key — update it in Settings → Plugins`;

const ERROR_BODY_MAX_CHARS = 300;

/**
 * A search API answered with a non-2xx status. The message names only the provider and the
 * status; the start of the body is kept apart (`responseBody`) for the server log, because it can
 * echo request details and must never reach a message people read.
 */
export class SearchHttpError extends Error {
  override name = "SearchHttpError";
  readonly responseBody: string;
  readonly status: number;

  constructor(provider: string, status: number, responseBody: string) {
    super(`${provider} search failed: HTTP ${status}`);
    this.responseBody = responseBody;
    this.status = status;
  }
}

/** The caller's signal plus a timeout that stays armed: whichever aborts first wins. */
export const withTimeout = (signal: AbortSignal, timeoutMs: number): AbortSignal =>
  AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);

/**
 * POSTs JSON to a search API and parses the response with `schema`. Non-2xx responses throw a
 * `SearchHttpError` (never with the request, which holds the key).
 */
export const postJson = async <TResponse>(options: {
  body: string;
  headers: Record<string, string>;
  provider: string;
  schema: z.ZodType<TResponse>;
  signal: AbortSignal;
  url: string;
}): Promise<TResponse> => {
  const response = await fetch(options.url, {
    body: options.body,
    headers: { "content-type": "application/json", ...options.headers },
    method: "POST",
    signal: withTimeout(options.signal, PROVIDER_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new SearchHttpError(
      options.provider,
      response.status,
      body.slice(0, ERROR_BODY_MAX_CHARS),
    );
  }
  const json: unknown = await response.json();
  return options.schema.parse(json);
};
