import { ORPCError, RPCSerializer } from "@orpc/client";
import { defaultShouldDehydrateQuery, QueryClient } from "@tanstack/react-query";

// oRPC's own serializer, so dehydrated data round-trips every type the RPC
// protocol supports (Date, Map, Set, BigInt, URL, NaN, Infinity) — plain JSON would
// hand the client a string where the server had a Date.
const serializer = new RPCSerializer();

/**
 * Answers that will be the same on every try: an unknown id, rejected input, missing access. A
 * retry only delays the error (three tries with backoff is ~7 s before "Not found" shows).
 */
const DETERMINISTIC_CODES: ReadonlySet<string> = new Set([
  "BAD_REQUEST",
  "CONFLICT",
  "FORBIDDEN",
  "NOT_FOUND",
  "PRECONDITION_FAILED",
  "UNAUTHORIZED",
]);

/** Retries a failed query twice, unless the server's answer won't change. */
export const shouldRetryQuery = (failureCount: number, error: Error): boolean =>
  !(error instanceof ORPCError && DETERMINISTIC_CODES.has(error.code)) && failureCount < 2;

/**
 * Where the client runs. On the server (RSC prefetch, SSR) a query gets one try: a retry during
 * SSR would go through the browser link without the viewer's cookies, and the browser retries
 * after hydration anyway.
 */
export type QueryClientEnvironment = "browser" | "server";

// No global mutation onSuccess — each mutation invalidates the keys it affects.
export const createQueryClient = (environment: QueryClientEnvironment = "browser") =>
  new QueryClient({
    defaultOptions: {
      dehydrate: {
        // FormData cannot ride the hydration payload into the browser, so keep
        // blobs inline in the JSON.
        serializeData: (data) => serializer.serialize(data, { useFormDataForBlobFields: false }),
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
        shouldRedactErrors: () =>
          // We should not catch Next.js server errors
          // as that's how Next.js detects dynamic pages
          // so we cannot redact them.
          // Next.js also automatically redacts errors for us
          // with better digests.
          false,
      },
      hydrate: {
        deserializeData: (data) => serializer.deserialize(data),
      },
      queries: {
        retry: environment === "server" ? false : shouldRetryQuery,
        // With SSR, we usually want to set some default staleTime
        // above 0 to avoid refetching immediately on the client
        staleTime: 30 * 1000,
      },
    },
  });
