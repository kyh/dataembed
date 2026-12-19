"use client";

import { pickableProfiles } from "@repo/contract/plugin/plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { CodeSnippet } from "#/components/app/code-snippet.tsx";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { mcpEndpoint } from "#/lib/agent/connect-snippets.ts";
import { orpc } from "#/orpc/client.ts";

/**
 * The agent profiles a person can pick, from every workspace plugin they see: for a copilot
 * thread, an automation, or a connected agent's MCP URL.
 */
export const WorkspaceProfiles = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  const plugins = readStateOf(useQuery(orpc.plugins.list.queryOptions({ input: { workspace } })));

  if (plugins.kind === "loading") {
    return <Skeleton className="h-24" />;
  }

  if (plugins.kind !== "ready") {
    return <ReadFallback read={plugins} />;
  }

  const profiles = pickableProfiles(plugins.data.plugins);

  if (profiles.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No profiles yet. A workspace plugin adds them: ask the copilot to make one, or add{" "}
        <code className="font-mono">profiles</code> to a plugin’s manifest.
      </p>
    );
  }

  return (
    <ul className="flex flex-col divide-y">
      {profiles.map((profile) => (
        <li key={profile.id} className="flex min-w-0 flex-col gap-2 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{profile.title}</span>
            <Link
              className="text-xs text-muted-foreground underline"
              href={pluginSettingsHref(workspace, profile.pluginId)}
            >
              {profile.plugin}
            </Link>
          </div>
          {profile.description === null ? null : (
            <p className="text-sm text-muted-foreground">{profile.description}</p>
          )}
          <CodeSnippet
            code={`${mcpEndpoint(origin)}?profile=${profile.id}`}
            label={`Copy the MCP URL for ${profile.title}`}
          />
        </li>
      ))}
    </ul>
  );
};
