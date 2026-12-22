"use client";

import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";

import { AgentPluginFooter, AgentPluginSection, useOwnVersion } from "./agent-plugin-section.tsx";
import { AskToChange } from "./ask-to-change.tsx";

const INSTRUCTIONS_PLUGIN_ID = "ws-instructions";

const ASK =
  "Change this workspace's standing instructions for agents (the ws-instructions plugin's instructions): ";

const InstructionsShown = ({ plugin }: { plugin: WorkspacePluginDetail | null }) => {
  const own = useOwnVersion(INSTRUCTIONS_PLUGIN_ID, "Instructions");
  const stored = plugin?.instructions ?? "";

  return (
    <div className="flex flex-col gap-3">
      {stored === "" ? (
        <p className="text-sm text-muted-foreground">
          None yet. Agents follow the app&apos;s own guide only.
        </p>
      ) : (
        <p className="rounded-md border bg-muted/40 p-3 text-sm whitespace-pre-wrap">{stored}</p>
      )}
      <AgentPluginFooter
        action={<AskToChange label="Ask the copilot to change them" prompt={ASK} />}
        own={own}
        pending={own.pending}
        version={plugin?.version ?? null}
      />
    </div>
  );
};

/** The workspace's standing notes for agents: one workspace plugin's `instructions`. */
export const WorkspaceInstructions = () => (
  <AgentPluginSection
    addsToo={({ instructions }) => instructions !== null}
    pluginId={INSTRUCTIONS_PLUGIN_ID}
    skeletonClassName="h-36"
  >
    {(plugin) => <InstructionsShown plugin={plugin} />}
  </AgentPluginSection>
);
