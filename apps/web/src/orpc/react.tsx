"use client";

import { createORPCClient, onError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import type { ContractClient } from "@repo/contract";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { toast } from "@repo/ui/components/sonner";

import { staleToastDescription } from "@/components/app/stale-tab-notice-message";

import { cachedWorkspaceName } from "./cached-workspace-name";
import { isWriteProcedure } from "./procedure-kind";
import { createQueryClient } from "./query-client";
import { createStaleTabGuard, storeStaleTabNotice } from "./stale-tab-guard";
import { isStaleWorkspaceError } from "./stale-workspace";
import { trackTyping, unsavedWork } from "./unsaved-work";

/** The one "this tab is out of date" toast: shown again, it replaces itself. */
const STALE_TAB_TOAST_ID = "stale-tab";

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
 * Decides what a tab does once it is out of date: it shows another workspace than the one its
 * session acts in now (someone switched workspaces in another tab, or the person was removed from
 * this one), so the server refuses its calls (`createStaleTabGuard`). Wired here to the browser,
 * the query cache and the toasts. On the server it never acts: nothing calls `remember` there,
 * and a link without a workspace header is never refused as stale.
 */
const staleTabGuard = createStaleTabGuard({
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
  dismissStaleToast: () => toast.dismiss(STALE_TAB_TOAST_ID),
  leave: (target) => {
    if (target === "home") {
      window.location.assign("/home");
    } else {
      window.location.reload();
    }
  },
  now: () => Date.now(),
  pathname: () => window.location.pathname,
  saveNotice: (notice) => storeStaleTabNotice(() => window.sessionStorage, notice),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  showStaleToast: ({ lostChange, reload, unsaved, workspaceName }) => {
    toast.warning(
      `This tab is out of date: it still shows ${workspaceName ?? "the workspace you had open"}.`,
      {
        action: { label: "Reload", onClick: reload },
        description: staleToastDescription({ lostChange, unsaved }),
        duration: Number.POSITIVE_INFINITY,
        id: STALE_TAB_TOAST_ID,
      },
    );
  },
  unsavedWork: () => unsavedWork(),
  workspaceName: (workspaceId) => cachedWorkspaceName(getQueryClient(), workspaceId),
});

/** True once this tab is known to be out of date (see `staleTabGuard`). */
export const isTabStale = () => staleTabGuard.isStale();

/**
 * Reloads a tab the person found out of date: from a page of one workspace's own (a record, a
 * data source) it opens home instead, which the reload would only show as "Not found".
 */
export const reloadStaleTab = () => staleTabGuard.reloadNow();

/**
 * Remembers the workspace this tab shows, from each page the server renders. Browser only: on the
 * server this module is shared by every request. A later page rendered for another workspace
 * means the tab is stale, and it leaves (`createStaleTabGuard`).
 */
export const rememberTabWorkspace = (workspaceId: string) => {
  if (typeof window !== "undefined") {
    staleTabGuard.remember(workspaceId);
  }
};

/**
 * What a call may tell the link besides its input. `movesWorkspace` marks the call that moves the
 * session to another workspace (switching, creating, leaving or deleting one, accepting an
 * invitation), made after `expectWorkspaceChange`: it goes out while the tab holds every other
 * call.
 */
export interface TabCallContext {
  movesWorkspace?: boolean;
}

/**
 * Says this tab is about to open another workspace itself: call it right before the call that
 * moves the session (sent with `movesWorkspace`), which then opens /home. Until the page is
 * replaced, the old page's other calls are held and their stale refusals ignored, so the tab
 * doesn't reload where it is. Returns `cancel`, for when that call fails with `failure`: the held
 * calls go out, the tab carries on, and a stale refusal of the failed call is handled like any
 * other (the tab was out of date: it leaves, saying the change was lost).
 */
export const expectWorkspaceChange = (): ((failure: Error | null) => void) => {
  const cancel = staleTabGuard.expectLeave();
  return (failure) => {
    cancel();
    if (failure !== null) {
      staleTabGuard.onError(failure, { write: true });
    }
  };
};

/**
 * Forgets the tab's workspace once it leaves the app's pages (`TabWorkspaceScope`): the docs
 * show no workspace, so their calls go without one, and a later page in the app is adopted as
 * the tab's workspace afresh.
 */
export const forgetTabWorkspace = () => {
  if (typeof window !== "undefined") {
    staleTabGuard.forget();
  }
};

const link = new RPCLink<TabCallContext>({
  // Until the tab knows its workspace, calls go without the header (the server uses the active one).
  headers: () => {
    const workspaceId = staleTabGuard.workspaceId();
    return workspaceId === null ? {} : { [WORKSPACE_HEADER]: workspaceId };
  },
  interceptors: [
    // A tab that is leaving sends nothing more but the call that moves it: the server would
    // refuse each other one as stale. An answer after the tab was found stale means it is current
    // again.
    (options) =>
      options.context.movesWorkspace === true
        ? options.next()
        : staleTabGuard.hold(() => options.next()),
    // oxlint-disable-next-line promise/prefer-await-to-callbacks -- an oRPC interceptor, not an error-first callback
    onError((error, options) => {
      if (error instanceof Error && typeof window !== "undefined") {
        // Only a refused write lost something the person did.
        staleTabGuard.onError(error, { write: isWriteProcedure(options.path) });
      }
      // An aborted call is react-query cancelling a query nobody watches any more, and a stale
      // refusal is the guard's to handle (it shows its own toast): neither is a fault.
      const expected =
        error instanceof Error && (error.name === "AbortError" || isStaleWorkspaceError(error));
      if (process.env.NODE_ENV === "development" && !expected) {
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
export const client: ContractClient<TabCallContext> = createORPCClient(link);

/**
 * Typesafe query/mutation option builders — use with TanStack Query hooks:
 * `useQuery(orpc.objects.get.queryOptions({ input: { object: slug } }))`.
 *
 * A plain module export rather than a React context: oRPC's utils are built
 * from the client, and the browser only ever has one.
 */
export const orpc = createTanstackQueryUtils(client);

/**
 * An idle tab makes no calls, so it would show a workspace it is no longer in until the person
 * acts. Shown or focused again, it asks the server (at most every 15 s); a stale tab is refused,
 * and the guard takes it from there.
 */
const checkTabWorkspace = async () => {
  try {
    await client.workspace.get({});
  } catch {
    // The link's onError has seen a refusal already; any other failure can wait.
  }
};

const recheckTab = () =>
  staleTabGuard.recheck(() => {
    void checkTabWorkspace();
  });

if (typeof window !== "undefined") {
  // What counts as unsaved work when the tab turns out to be stale (`unsavedWork`).
  trackTyping();
  // A page restored from the back/forward cache is live again (see `createStaleTabGuard`).
  window.addEventListener("pageshow", (event) => staleTabGuard.onPageShow(event.persisted));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      recheckTab();
    }
  });
  window.addEventListener("focus", recheckTab);
}

export const ORPCReactProvider = (props: { children: React.ReactNode }) => {
  const queryClient = getQueryClient();

  return <QueryClientProvider client={queryClient}>{props.children}</QueryClientProvider>;
};
