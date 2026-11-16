import { createORPCClient, onError, ORPCError } from "@orpc/client";
import type { Client } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RetryLinkPluginContext } from "@orpc/client/plugins";
import { RetryLinkPlugin } from "@orpc/client/plugins";
import { createTanstackQueryUtils, ProcedureUtils } from "@orpc/tanstack-query";

import type { ContractClient } from "@repo/contract";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { refusalReasonOf } from "@repo/contract/error-data";
import type { ProcedurePath } from "@repo/contract/procedure-path";

const notAMemberListeners = new Set<() => void>();

/** Fires when a call is refused as `not-a-member`: removed while the page was open. */
export const onNotAMember = (listener: () => void) => {
  notAMemberListeners.add(listener);
  return () => {
    notAMemberListeners.delete(listener);
  };
};

const link = new RPCLink<RetryLinkPluginContext>({
  interceptors: [
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- an oRPC interceptor, not an error-first callback
    onError((error) => {
      if (refusalReasonOf(error) === "not-a-member") {
        for (const listener of notAMemberListeners) {
          listener();
        }
      }
      // Not ORPCError (the caller shows it), AbortError (react-query cancelling) or fetch's own
      // TypeError for a call no answer came back to: the caller shows that too, and a page that
      // reloads kills its calls that way, which is no error to log.
      if (
        process.env.NODE_ENV === "development" &&
        error instanceof Error &&
        !(error instanceof ORPCError) &&
        !(error instanceof TypeError) &&
        error.name !== "AbortError"
      ) {
        console.error(error);
      }
    }),
  ],
  // Per call, not at module load: SSR evaluates this module too, and refuses there, since a call
  // to its own origin carries none of the viewer's cookies. The server reads via `@/orpc/server`.
  origin: () => {
    if (typeof window !== "undefined") {
      return window.location.origin;
    }
    throw new Error(
      "The browser RPC link doesn't run on the server: prefetch this read in the page (@/orpc/server).",
    );
  },
  // A call retries only when it asks to (`context.retry`): a stream, as an EventSource would.
  plugins: [new RetryLinkPlugin()],
  url: "/api/orpc",
});

// Module-local: a raw call would bypass the cache that applies each write's invalidations.
const client: ContractClient = createORPCClient(link);

/** A module export, not a React context: the browser only ever has one client. */
export const orpc = createTanstackQueryUtils(client);

/**
 * For a procedure named as data (a workspace plugin's panel). Same keys as `orpc`, so cached reads
 * and write invalidations are shared.
 */
export const procedureUtilsAt = ([namespace, procedure]: ProcedurePath) => {
  const path = [namespace, procedure];
  const call: Client<Record<never, never>, JsonObject, JsonValue, Error> = async (input, options) =>
    jsonValueSchema.parse(await link.call(path, input, { ...options, context: {} }));
  return new ProcedureUtils(path, call);
};
