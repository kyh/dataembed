"use client";

import { Suspense, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { Skeleton } from "@repo/ui/components/skeleton";

import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { useIsWorkspaceAdmin } from "@/hooks/use-is-workspace-admin";

import { ApiKeysPanel } from "./api-keys-panel";
import { ConnectAgent } from "./connect-agent";
import { ConnectedAppsPanel } from "./connected-apps-panel";
import { ModelSettings } from "./model-settings";

/** An origin never changes under a page; this only satisfies the store contract. */
const subscribeToOrigin = (onChange: () => void) => {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
};

/**
 * Where this app is served, for snippets. Until hydrated, the origin the server rendered with
 * (from the request), so the server and the hydrating client render the same snippet.
 */
const useOrigin = (serverOrigin: string) =>
  useSyncExternalStore(
    subscribeToOrigin,
    () => window.location.origin,
    () => serverOrigin,
  );

const Panel = ({
  children,
  description,
  id,
  title,
}: {
  children: ReactNode;
  description: ReactNode;
  id: string;
  title: string;
}) => (
  <section
    aria-labelledby={id}
    className="flex flex-col gap-5 rounded-lg border bg-card p-4 md:p-6"
  >
    <div>
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>
    </div>
    {children}
  </section>
);

/** Settings → AI & agents: the workspace model, and keys + setup for bring-your-own agents. */
export const AiSettingsView = ({ serverOrigin }: { serverOrigin: string }) => {
  const origin = useOrigin(serverOrigin);
  const admin = useIsWorkspaceAdmin();
  return (
    <SettingsSection
      title="AI & agents"
      description="Choose the model behind AI columns, web search planning and the copilot — or bring your own agent and let it work on the CRM over MCP."
    >
      <Panel
        id="ai-model"
        title="Model"
        description="Used for every AI feature in this workspace. Changes apply to the next model call."
      >
        <Suspense fallback={<Skeleton className="h-72" />}>
          <ModelSettings readOnly={!admin} />
        </Suspense>
      </Panel>
      <Panel
        id="byo-agent"
        title="Bring your own agent"
        description="Claude, ChatGPT, Claude Code, Cursor or your own scripts can work on the CRM over MCP: connect an app by signing in, or give a script a workspace API key. Each acts with the scopes it was given and shows up by name in record activity."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <ConnectedAppsPanel />
        </Suspense>
        {admin ? (
          <Suspense fallback={<Skeleton className="h-32" />}>
            <ApiKeysPanel origin={origin} />
          </Suspense>
        ) : (
          <AdminOnlyNote>Only workspace admins can create and revoke API keys.</AdminOnlyNote>
        )}
        <div className="border-t pt-5">
          <ConnectAgent origin={origin} />
        </div>
      </Panel>
    </SettingsSection>
  );
};
