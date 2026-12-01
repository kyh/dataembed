import { createORPCClient, onError, ORPCError } from "@orpc/client";
import type { Client } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RetryLinkPluginContext } from "@orpc/client/plugins";
import { RetryLinkPlugin } from "@orpc/client/plugins";
import { createTanstackQueryUtils, ProcedureUtils } from "@orpc/tanstack-query";
import type { ContractClient } from "@repo/contract";
import { refusalReasonOf } from "@repo/contract/error-data";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";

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
    onError((failure) => {
      if (refusalReasonOf(failure) === "not-a-member") {
        for (const listener of notAMemberListeners) {
          listener();
        }
      }

      if (
        process.env.NODE_ENV === "development" &&
        failure instanceof Error &&
        !(failure instanceof ORPCError) &&
        !(failure instanceof TypeError) &&
        failure.name !== "AbortError"
      ) {
        console.error(failure);
      }
    }),
  ],
  origin: () => {
    if (typeof window !== "undefined") {
      return window.location.origin;
    }

    throw new Error(
      "The browser RPC link doesn't run on the server: prefetch this read in the page (#/orpc/server.tsx).",
    );
  },
  plugins: [new RetryLinkPlugin()],
  url: "/api/orpc",
});

const client: ContractClient = createORPCClient(link);

/** A module export, not a React context: the browser only ever has one client. */
export const orpc = createTanstackQueryUtils(client);

/**
 * For a procedure named as data (a workspace plugin's panel). Same keys as `orpc`, so cached reads
 * and write invalidations are shared.
 */
export const procedureUtilsAt = ([namespace, procedure]: ProcedurePath) => {
  const path = [namespace, procedure];

  const call: Client<object, JsonObject, JsonValue, Error> = async (input, options) =>
    jsonValueSchema.parse(await link.call(path, input, { ...options, context: {} }));

  return new ProcedureUtils(path, call);
};
