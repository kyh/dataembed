import type { z } from "zod";

/** Per-call ceiling, so one slow provider can't hold a job step past its budget. */
export const PROVIDER_TIMEOUT_MS = 15_000;

const ERROR_BODY_MAX_CHARS = 300;

/** The caller's signal plus a timeout that stays armed: whichever aborts first wins. */
export const withTimeout = (signal: AbortSignal, timeoutMs: number): AbortSignal =>
  AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);

/**
 * POSTs JSON to a search API and parses the response with `schema`. Non-2xx responses throw
 * with the provider name, status and the start of the body (never the request, which holds
 * the key).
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
    throw new Error(
      `${options.provider} search failed: ${response.status} ${body.slice(0, ERROR_BODY_MAX_CHARS)}`,
    );
  }
  const json: unknown = await response.json();
  return options.schema.parse(json);
};
