/*
 * The browser's oRPC client: the link to `/api/orpc`, the raw typed client and the TanStack Query
 * utils (`orpc`) every query and mutation is built from. React-free, so the cache's mutation
 * effects (`mutation-effects.ts`) build their keys from the same utils the pages read with.
 */
import { createORPCClient, onError, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { QueryClient } from "@tanstack/react-query";

import type { ContractClient } from "@repo/contract";
import { notAMemberData } from "@repo/contract/error-data";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";

/**
 * What a call tells the link besides its input: the workspace it acts in, by slug (the page's
 * URL names it), sent as `WORKSPACE_HEADER`. A call outside any workspace (the person's
 * workspaces, an invitation) names none.
 */
export interface CallContext {
  workspace?: string;
}

/** The context of a raw `client` call in `workspace`: `client.agent.token(input, inWorkspace(slug))`. */
export const inWorkspace = (workspace: string) =>
  ({ context: { workspace } }) satisfies { context: CallContext };

/** Who hears that a call was refused because the person isn't a member of its workspace. */
const notAMemberListeners = new Set<(workspace: string) => void>();

/**
 * Calls `listener` with the workspace of each call refused because the person isn't a member of
 * it (`notAMemberData`): removed while its page was open. Returns the unsubscribe.
 */
export const onNotAMember = (listener: (workspace: string) => void) => {
  notAMemberListeners.add(listener);
  return () => {
    notAMemberListeners.delete(listener);
  };
};

const link = new RPCLink<CallContext>({
  headers: ({ context }) =>
    context.workspace === undefined ? {} : { [WORKSPACE_HEADER]: context.workspace },
  interceptors: [
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- an oRPC interceptor, not an error-first callback
    onError((error, options) => {
      const { workspace } = options.context;
      if (
        workspace !== undefined &&
        error instanceof ORPCError &&
        notAMemberData.safeParse(error.data).success
      ) {
        for (const listener of notAMemberListeners) {
          listener(workspace);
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
    if (typeof window === "undefined") {
      throw new TypeError(
        "The browser RPC link doesn't run on the server: prefetch this read in the page (@/orpc/server).",
      );
    }
    return window.location.origin;
  },
  url: "/api/orpc",
});

/**
 * Raw typed client, for the calls that aren't the app's reads or writes (the copilot's stream
 * token). It bypasses the query cache, so no write goes through it: writes are mutations
 * (`useMutation(orpc.<ns>.<proc>.mutationOptions())`), whose effects the cache applies. A call in
 * a workspace names it (`inWorkspace`).
 */
export const client: ContractClient<CallContext> = createORPCClient(link);

/**
 * The workspace each query client serves. A tab keeps a query client per workspace it shows
 * (`useQueryClientFor`), so one workspace's answers never show on another's pages, whose query
 * keys are the same.
 */
const workspaceOfQueryClient = new WeakMap<QueryClient, string>();

/** Makes the queries and mutations run in `queryClient` act in `workspace`. */
export const serveWorkspace = (queryClient: QueryClient, workspace: string) => {
  workspaceOfQueryClient.set(queryClient, workspace);
};

/** A call's context, in the workspace of the query client it runs in unless it names one. */
const inQueryClientWorkspace = <TContext extends CallContext>(
  context: TContext,
  queryClient: QueryClient,
): TContext => ({
  ...context,
  workspace: context.workspace ?? workspaceOfQueryClient.get(queryClient),
});

/**
 * Typesafe query/mutation option builders — use with TanStack Query hooks:
 * `useQuery(orpc.objects.get.queryOptions({ input: { object: slug } }))`. Each call acts in the
 * workspace of the query client it runs in: the page's (`WorkspaceProvider`).
 *
 * A plain module export rather than a React context: oRPC's utils are built
 * from the client, and the browser only ever has one.
 */
export const orpc = createTanstackQueryUtils(client, {
  infiniteInterceptors: [
    ({ next, ...options }) =>
      next({
        ...options,
        context: inQueryClientWorkspace(options.context, options.fnContext.client),
      }),
  ],
  mutationInterceptors: [
    ({ next, ...options }) =>
      next({
        ...options,
        context: inQueryClientWorkspace(options.context, options.fnContext.client),
      }),
  ],
  queryInterceptors: [
    ({ next, ...options }) =>
      next({
        ...options,
        context: inQueryClientWorkspace(options.context, options.fnContext.client),
      }),
  ],
});
