import { ORPCError, RPCSerializer } from "@orpc/client";
import { defaultShouldDehydrateQuery, MutationCache, QueryClient } from "@tanstack/react-query";

import { answerWithWarning, showError, showWriteWarning } from "@/lib/show-error";

import { createMutationEffects } from "./mutation-effects";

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
type QueryClientEnvironment = "browser" | "server";

/**
 * Every mutation's effects, applied once, here: the reads its procedure changes
 * (`mutation-effects.ts`, by the mutation key oRPC gives it), its failure as an error toast unless
 * it shows that itself (`meta.errorToast: false`), and a write's warning. A mutation's own
 * callbacks only add what is its own.
 */
const createMutationCache = () => {
  const effects = createMutationEffects();
  return new MutationCache({
    onError: (error, _variables, _onMutateResult, mutation) => {
      if (mutation.meta?.errorToast !== false) {
        showError(error);
      }
    },
    onMutate: (_variables, mutation) => {
      effects.started(mutation);
    },
    onSettled: (data, error, variables, _onMutateResult, mutation, { client }) =>
      effects.settled(client, { data, error, mutation, variables }),
    onSuccess: (data) => {
      const answer = answerWithWarning.safeParse(data);
      if (answer.success) {
        showWriteWarning(answer.data.warning);
      }
    },
  });
};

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
    mutationCache: createMutationCache(),
  });
