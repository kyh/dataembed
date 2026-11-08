/*
 * The browser's oRPC client: the link to `/api/orpc` and the TanStack Query utils (`orpc`) every
 * query and mutation is built from. React-free.
 */
import { createORPCClient, onError, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";

import type { ContractClient } from "@repo/contract";
import { notAMemberData } from "@repo/contract/error-data";

/** Who hears that a call was refused because the person isn't a member of its workspace. */
const notAMemberListeners = new Set<() => void>();

/**
 * Calls `listener` whenever a call is refused because the person isn't a member of the workspace
 * it names (`notAMemberData`): removed while its page was open. Returns the unsubscribe.
 */
export const onNotAMember = (listener: () => void) => {
  notAMemberListeners.add(listener);
  return () => {
    notAMemberListeners.delete(listener);
  };
};

const link = new RPCLink({
  interceptors: [
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- an oRPC interceptor, not an error-first callback
    onError((error) => {
      if (error instanceof ORPCError && notAMemberData.safeParse(error.data).success) {
        for (const listener of notAMemberListeners) {
          listener();
        }
      }
      // An ORPCError is the server's deliberate answer, which its caller shows and the server
      // logs when unexpected; an AbortError is react-query cancelling.
      if (
        process.env.NODE_ENV === "development" &&
        error instanceof Error &&
        !(error instanceof ORPCError) &&
        error.name !== "AbortError"
      ) {
        console.error(error);
      }
    }),
  ],
  // Resolved per call, not at module load: this module is evaluated during SSR too. There it
  // refuses: a call to the server's own origin would carry none of the viewer's cookies, so it
  // could only be refused. The server reads in-process instead (`@/orpc/server`).
  origin: () => {
    if (typeof window !== "undefined") {
      return window.location.origin;
    }
    throw new Error(
      "The browser RPC link doesn't run on the server: prefetch this read in the page (@/orpc/server).",
    );
  },
  url: "/api/orpc",
});

/**
 * The typed client the utils below are built from. Module-local: every read and write goes
 * through the utils, so the cache applies each write's invalidations.
 */
const client: ContractClient = createORPCClient(link);

/**
 * Typesafe query/mutation option builders — use with TanStack Query hooks:
 * `useQuery(orpc.objects.get.queryOptions({ input: { object: slug, workspace } }))`. Every call in
 * a workspace names it (`useWorkspaceSlug()`), so its query keys never meet another workspace's.
 *
 * A plain module export rather than a React context: oRPC's utils are built
 * from the client, and the browser only ever has one.
 */
export const orpc = createTanstackQueryUtils(client);
