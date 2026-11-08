"use client";

import { Suspense } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";

import { Skeleton } from "@repo/ui/components/skeleton";
import { useMayCall } from "@repo/plugin-sdk/app";

import { ApprovalsPanel } from "@/components/approvals/approvals-panel";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsPanel, SettingsSection } from "@/components/settings/settings-nav";

import { ApiKeysPanel } from "./api-keys-panel";
import { ConnectAgent } from "./connect-agent";
import { ConnectedAppsPanel } from "./connected-apps-panel";

/**
 * Settings → AI & agents: keys and setup for bring-your-own agents, and the changes agents asked
 * for that wait for approval.
 */
export const AiSettingsView = ({ serverOrigin }: { serverOrigin: string }) => {
  // Where this app is served, for snippets: until hydrated, the origin the server rendered with
  // (from the request), so the server and the hydrating client render the same snippet.
  const origin = useIsHydrated() ? window.location.origin : serverOrigin;
  // The page prefetches the keys for the same people (`mayCall`).
  const mayManageKeys = useMayCall(["apiKeys", "list"]);
  return (
    <SettingsSection
      title="AI & agents"
      description="Bring your own agent and let it work on the CRM over MCP."
    >
      <SettingsPanel
        title="Bring your own agent"
        description="Claude, ChatGPT, Claude Code, Cursor or your own scripts can work on the CRM over MCP: connect an app by signing in, or give a script a workspace API key. Each acts with the scope it was given and shows up by name in record activity."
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
      <SettingsPanel
        title="Approvals"
        description="A change an agent asks for that can’t be undone (a delete, a credential, the team, the workspace) waits here until an owner or admin approves it, and then runs as the agent that asked. Unanswered, it expires after 24 hours."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <ApprovalsPanel />
        </Suspense>
      </SettingsPanel>
    </SettingsSection>
  );
};
