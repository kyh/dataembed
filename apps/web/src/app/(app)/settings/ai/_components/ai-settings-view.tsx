"use client";

import { Suspense } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";

import { Skeleton } from "@repo/ui/components/skeleton";

import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsPanel, SettingsSection } from "@/components/settings/settings-nav";
import { useMayCall } from "@/hooks/use-may-call";

import { ApiKeysPanel } from "./api-keys-panel";
import { ConnectAgent } from "./connect-agent";
import { ConnectedAppsPanel } from "./connected-apps-panel";
import { ModelSettings } from "./model-settings";

/** Settings → AI & agents: the workspace model, and keys + setup for bring-your-own agents. */
export const AiSettingsView = ({ serverOrigin }: { serverOrigin: string }) => {
  // Where this app is served, for snippets: until hydrated, the origin the server rendered with
  // (from the request), so the server and the hydrating client render the same snippet.
  const origin = useIsHydrated() ? window.location.origin : serverOrigin;
  const mayChangeModel = useMayCall(["ai", "updateSettings"]);
  // The page prefetches the keys for the same people (`mayCall`).
  const mayManageKeys = useMayCall(["apiKeys", "list"]);
  return (
    <SettingsSection
      title="AI & agents"
      description="Choose the model behind AI columns, web search planning and the copilot — or bring your own agent and let it work on the CRM over MCP."
    >
      <SettingsPanel
        title="Model"
        description="Used for every AI feature in this workspace. Changes apply to the next model call."
      >
        <Suspense fallback={<Skeleton className="h-72" />}>
          <ModelSettings readOnly={!mayChangeModel} />
        </Suspense>
      </SettingsPanel>
      <SettingsPanel
        title="Bring your own agent"
        description="Claude, ChatGPT, Claude Code, Cursor or your own scripts can work on the CRM over MCP: connect an app by signing in, or give a script a workspace API key. Each acts with the scopes it was given and shows up by name in record activity."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <ConnectedAppsPanel />
        </Suspense>
        {mayManageKeys ? (
          <Suspense fallback={<Skeleton className="h-32" />}>
            <ApiKeysPanel origin={origin} />
          </Suspense>
        ) : (
          <AdminOnlyNote>Only workspace admins can create and revoke API keys.</AdminOnlyNote>
        )}
        <div className="border-t pt-5">
          <ConnectAgent origin={origin} />
        </div>
      </SettingsPanel>
    </SettingsSection>
  );
};
