"use client";

import { createORPCClient, onError, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import type { ContractClient } from "@repo/contract";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { createQueryClient } from "./query-client";

let clientQueryClientSingleton: QueryClient | undefined;
const getQueryClient = () => {
  if (typeof window === "undefined") {
    // Server: always make a new query client
    return createQueryClient("server");
  }
  // Browser: use singleton pattern to keep the same query client
  return (clientQueryClientSingleton ??= createQueryClient());
};

const getBaseUrl = () => {
  if (typeof window !== "undefined") {
    return window.location.origin;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return `http://localhost:${process.env.PORT ?? 3000}`;
};

/**
 * The workspace this tab shows, once known: the one the server rendered its first page for
 * (`TabWorkspace`). Sent as `WORKSPACE_HEADER` with every call, so the server refuses (CONFLICT)
 * a call meant for a workspace the person was removed from in the meantime, instead of quietly
 * acting in another workspace than the one on screen.
 */
let tabWorkspaceId: string | null = null;

/** Set while the tab, found stale, reloads (see `rememberTabWorkspace`). */
let reloading = false;

/** How long a call made during that reload waits for the page to be replaced. */
const RELOAD_HOLD_MS = 8000;

/** The server's own words for a stale tab, so the call fails as the server would refuse it. */
const STALE_TAB_MESSAGE =
  "This tab shows a different workspace than the one you're signed in to now. Reload the page.";

/**
 * Holds a call while the page is being replaced: nobody will be left to read its answer. If the
 * reload never happens (stopped with Esc or `window.stop()`), the call fails as stale after
 * `RELOAD_HOLD_MS` instead of hanging, so the page offers its Reload button, and the flag is
 * cleared so the next page rendered for another workspace starts a reload again.
 */
const untilReloaded = () =>
  // oxlint-disable-next-line promise/avoid-new -- settles from a timer, which has no promise form here
  new Promise<never>((_resolve, reject) => {
    setTimeout(() => {
      reloading = false;
      reject(new ORPCError("CONFLICT", { message: STALE_TAB_MESSAGE }));
    }, RELOAD_HOLD_MS);
  });

// A page restored from the back/forward cache may have been frozen mid-reload; it is live again.
if (typeof window !== "undefined") {
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      reloading = false;
    }
  });
}

/**
 * Remembers the workspace this tab shows, from each page the server renders. Browser only: on the
 * server this module is shared by every request.
 *
 * A later page rendered for another workspace means the tab is stale: someone else signed in
 * from another tab, or this person lost access to the workspace. The server already renders the
 * new workspace while every call from this tab would still be refused as the old one, so the tab
 * reloads. A load starts this module and the query cache afresh, so it can't loop.
 */
export const rememberTabWorkspace = (workspaceId: string) => {
  if (typeof window === "undefined") {
    return;
  }
  if (tabWorkspaceId === null) {
    tabWorkspaceId = workspaceId;
  } else if (tabWorkspaceId !== workspaceId && !reloading) {
    reloading = true;
    window.location.reload();
  }
};

const link = new RPCLink({
  // Until the tab knows its workspace, calls go without the header (the server uses the active one).
  headers: () => (tabWorkspaceId === null ? {} : { [WORKSPACE_HEADER]: tabWorkspaceId }),
  interceptors: [
    // A reloading tab sends nothing more: the server would refuse each call as the old workspace.
    (options) => (reloading ? untilReloaded() : options.next()),
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- an oRPC interceptor, not an error-first callback
    onError((error) => {
      // An aborted call is react-query cancelling a query nobody watches any more, not a fault.
      const aborted = error instanceof Error && error.name === "AbortError";
      if (process.env.NODE_ENV === "development" && !aborted) {
        console.error(error);
      }
    }),
  ],
  // Resolved per call, not at module load: this module is evaluated during SSR
  // too, where `window` is absent and the deploy URL comes from the environment.
  origin: () => getBaseUrl(),
  url: "/api/orpc",
});

/**
 * Raw typed client for the imperative call sites that fire outside
 * react-query. Those calls bypass the cache, so they invalidate the keys they
 * affect by hand.
 */
export const client: ContractClient = createORPCClient(link);

/**
 * Typesafe query/mutation option builders — use with TanStack Query hooks:
 * `useQuery(orpc.objects.get.queryOptions({ input: { object: slug } }))`.
 *
 * A plain module export rather than a React context: oRPC's utils are built
 * from the client, and the browser only ever has one.
 */
export const orpc = createTanstackQueryUtils(client);

export const ORPCReactProvider = (props: { children: React.ReactNode }) => {
  const queryClient = getQueryClient();

  return <QueryClientProvider client={queryClient}>{props.children}</QueryClientProvider>;
};
