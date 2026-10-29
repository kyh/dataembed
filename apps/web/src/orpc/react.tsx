"use client";

import { createORPCClient, onError, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { useMemo } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import type { ContractClient } from "@repo/contract";
import { notAMemberData } from "@repo/contract/error-data";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";

import { createQueryClient } from "./query-client";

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
 * What a call tells the link besides its input: the workspace it acts in, by slug (the page's
 * URL names it), sent as `WORKSPACE_HEADER`. A call outside any workspace (the person's
 * workspaces, an invitation) names none.
 */
export interface CallContext {
  workspace?: string;
}

/** The context of a raw `client` call in `workspace`: `client.views.update(input, inWorkspace(slug))`. */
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
  // Resolved per call, not at module load: this module is evaluated during SSR
  // too, where `window` is absent and the deploy URL comes from the environment.
  origin: () => getBaseUrl(),
  url: "/api/orpc",
});

/**
 * Raw typed client for the imperative call sites that fire outside react-query. Those calls
 * bypass the cache, so they invalidate the keys they affect by hand, and a call in a workspace
 * names it (`inWorkspace`).
 */
export const client: ContractClient<CallContext> = createORPCClient(link);

/**
 * The workspace each query client serves. A tab keeps a query client per workspace it shows
 * (`queryClientFor`), so one workspace's answers never show on another's pages, whose query keys
 * are the same.
 */
const workspaceOfQueryClient = new WeakMap<QueryClient, string>();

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

/** A query client whose calls act in `workspace` (null: in none). */
const createWorkspaceQueryClient = (
  workspace: string | null,
  environment: "browser" | "server",
) => {
  const queryClient = createQueryClient(environment);
  if (workspace !== null) {
    workspaceOfQueryClient.set(queryClient, workspace);
  }
  return queryClient;
};

/** The browser's query clients: one for the pages outside any workspace, one per workspace. */
const browserQueryClients = new Map<string | null, QueryClient>();

/**
 * The query client of the pages of `workspace` (null: the pages outside any). In the browser, one
 * per workspace for the tab's life, so going back to a workspace finds its cache; on the server,
 * a new one per render (each request renders afresh).
 */
export const useQueryClientFor = (workspace: string | null) => {
  const rendered = useMemo(
    () => (typeof window === "undefined" ? createWorkspaceQueryClient(workspace, "server") : null),
    [workspace],
  );
  if (rendered !== null) {
    return rendered;
  }
  let queryClient = browserQueryClients.get(workspace);
  if (queryClient === undefined) {
    queryClient = createWorkspaceQueryClient(workspace, "browser");
    browserQueryClients.set(workspace, queryClient);
  }
  return queryClient;
};

/** The query client of the pages outside any workspace (signing in, an invitation, the docs). */
export const ORPCReactProvider = (props: { children: React.ReactNode }) => (
  <QueryClientProvider client={useQueryClientFor(null)}>{props.children}</QueryClientProvider>
);
