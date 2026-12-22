"use client";

import { AI_PANEL_IDS } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Suspense } from "react";

import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { SettingsCard, SettingsPage } from "#/components/settings/settings-page.tsx";

import { AgentModelChoice } from "./agent-model-choice.tsx";
import { ApiKeyList } from "./api-key-list.tsx";
import { ApprovalList } from "./approval-list.tsx";
import { AutomationList } from "./automation-list.tsx";
import { ConnectAgent } from "./connect-agent.tsx";
import { ConnectedAppList } from "./connected-app-list.tsx";
import { McpServerList } from "./mcp-server-list.tsx";
import { UsageThisMonth } from "./usage-this-month.tsx";
import { WorkspaceInstructions } from "./workspace-instructions.tsx";
import { WorkspaceProfiles } from "./workspace-profiles.tsx";
import { WorkspaceSkills } from "./workspace-skills.tsx";

/**
 * Settings → AI & agents: first the changes agents asked for that wait for approval (where the
 * sidebar's badge leads), then the model the workspace's agents run on, their standing instructions
 * and skills, this month's AI spend, its automations and the MCP servers agents may use, and keys
 * and setup for bring-your-own agents. `origin` is what the MCP server calls itself (`APP_URL`, as
 * in `MCP_RESOURCE`), not the address bar's host: an MCP URL on another alias of the app is a
 * resource the OAuth check refuses.
 */
export const AiSettings = ({ origin }: { origin: string }) => {
  const mayManageKeys = useMayCall(["apiKeys", "list"]);

  return (
    <SettingsPage
      title="AI & agents"
      description="Choose the model AI runs on, bring your own agent and let it work on your data over MCP."
    >
      <SettingsCard
        id={AI_PANEL_IDS.approvals}
        title="Approvals"
        description="A change an agent asks for that can’t be undone (a delete, a credential, the team, the workspace) waits here until an owner or admin approves it, and then runs as the agent that asked. Unanswered, it expires after 24 hours."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <ApprovalList />
        </Suspense>
      </SettingsCard>
      <SettingsCard
        title="Model"
        description="The copilot, every AI job, and the SQL console's edits and fixes and Ask AI filters run on this model, through the Vercel AI Gateway. Budgets stay in dollars, so a pricier model reaches its budget sooner."
      >
        <AgentModelChoice />
      </SettingsCard>
      <SettingsCard
        title="Instructions"
        description="Standing notes every copilot thread, AI job, automation run and connected agent gets: conventions, what your objects mean, how to answer. Yours until an owner or admin saves them for everyone; other workspace plugins can add their own."
      >
        <WorkspaceInstructions />
      </SettingsCard>
      <SettingsCard
        title="Skills"
        description="Step-by-step procedures your team repeats, one task each. Agents see each skill's name and when to use it, and load its steps only when a task needs them. Yours until an owner or admin saves them for everyone."
      >
        <WorkspaceSkills />
      </SettingsCard>
      <SettingsCard
        title="Profiles"
        description="A profile tells an agent more about how to work: instructions, and skills to load first. Pick one for a copilot thread or an automation, or add it to a connected agent’s MCP URL. It never changes which tools an agent has."
      >
        <WorkspaceProfiles origin={origin} />
      </SettingsCard>
      <SettingsCard
        title="Usage this month"
        description="What the workspace's AI use has cost since the month began: copilot threads, AI fills, web finds, automation runs, and the SQL console's and Ask AI's model calls."
      >
        <Suspense fallback={<Skeleton className="h-28" />}>
          <UsageThisMonth />
        </Suspense>
      </SettingsCard>
      <SettingsCard
        id={AI_PANEL_IDS.automations}
        title="Automations"
        description="An automation runs its prompt when an object's records change, on a schedule, or when another service calls its webhook. Its runs are AI use the workspace pays for and act as its maker; changes its own runs make never wake an automation."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <AutomationList />
        </Suspense>
      </SettingsCard>
      <SettingsCard
        title="MCP servers"
        description="Other MCP servers whose tools the copilot and AI jobs may use, such as GitHub or your docs. An automation uses only the servers it names."
      >
        <Suspense fallback={<Skeleton className="h-24" />}>
          <McpServerList />
        </Suspense>
      </SettingsCard>
      <SettingsCard
        title="Bring your own agent"
        description="Claude, ChatGPT, Claude Code, Cursor or your own scripts can work on your data over MCP: connect an app by signing in, or give a script a workspace API key. Each acts with the scope it was given and shows up by name in record activity."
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
    </SettingsPage>
  );
};
