"use client";

import { Suspense } from "react";

import { Skeleton } from "@repo/ui/components/skeleton";
import { useMayCall } from "@repo/plugin-sdk/app";

import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsCard, SettingsPage } from "@/components/settings/settings-page";

import { AgentModelChoice } from "./agent-model-choice";
import { ApiKeyList } from "./api-key-list";
import { ApprovalList } from "./approval-list";
import { ConnectAgent } from "./connect-agent";
import { ConnectedAppList } from "./connected-app-list";

/**
 * Settings → AI & agents: the model the workspace's agents run on, keys and setup for
 * bring-your-own agents, and the changes agents asked for that wait for approval. `origin` is what the MCP server calls itself (`APP_URL`, as in
 * `MCP_RESOURCE`), not the address bar's host: an MCP URL on another alias of the app is a resource
 * the OAuth check refuses.
 */
export const AiSettings = ({ origin }: { origin: string }) => {
  const mayManageKeys = useMayCall(["apiKeys", "list"]);

  return (
    <SettingsPage
      title="AI & agents"
      description="Choose the model AI runs on, bring your own agent and let it work on the CRM over MCP."
    >
      <SettingsCard
        title="Model"
        description="The copilot and every AI job here run on this model, through the Vercel AI Gateway. Budgets stay in dollars, so a pricier model reaches its budget sooner."
      >
        <AgentModelChoice />
      </SettingsCard>
      <SettingsCard
        title="Bring your own agent"
        description="Claude, ChatGPT, Claude Code, Cursor or your own scripts can work on the CRM over MCP: connect an app by signing in, or give a script a workspace API key. Each acts with the scope it was given and shows up by name in record activity."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <ConnectedAppList />
        </Suspense>
        {mayManageKeys ? (
          <Suspense fallback={<Skeleton className="h-32" />}>
            <ApiKeyList origin={origin} />
          </Suspense>
        ) : (
          <AdminOnlyNote>Only workspace admins can create and revoke API keys.</AdminOnlyNote>
        )}
        <div className="border-t pt-5">
          <ConnectAgent origin={origin} withKeys={mayManageKeys} />
        </div>
      </SettingsCard>
      <SettingsCard
        title="Approvals"
        description="A change an agent asks for that can’t be undone (a delete, a credential, the team, the workspace) waits here until an owner or admin approves it, and then runs as the agent that asked. Unanswered, it expires after 24 hours."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <ApprovalList />
        </Suspense>
      </SettingsCard>
    </SettingsPage>
  );
};
