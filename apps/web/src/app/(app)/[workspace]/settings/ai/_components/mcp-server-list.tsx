"use client";

import { roleReaches } from "@repo/contract/access";
import type { McpServer } from "@repo/contract/mcp-server/mcp-server-schema";
import { useWorkspaceRole } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Switch } from "@repo/ui/components/switch";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { PlusIcon, ServerIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { EmptyNote, SettingsTable } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

import { AddMcpServerDialog } from "./add-mcp-server-dialog.tsx";
import type { McpServerCheck } from "./mcp-server-check-note.tsx";
import { McpServerCheckNote } from "./mcp-server-check-note.tsx";

const ServerRow = ({
  check,
  checking,
  mayManage,
  onCheck,
  onRemove,
  onToggle,
  server,
  toggling,
}: {
  check: McpServerCheck | undefined;
  checking: boolean;
  mayManage: boolean;
  onCheck: () => void;
  onRemove: () => void;
  onToggle: (enabled: boolean) => void;
  server: McpServer;
  toggling: boolean;
}) => (
  <tr className={cn("border-b last:border-0", !server.enabled && "text-muted-foreground")}>
    <td className="py-3 pr-3 align-top">
      <div className="flex max-w-72 flex-col gap-1">
        <span className="font-medium text-foreground">{server.name}</span>
        <span className="text-xs text-muted-foreground">{server.description}</span>
        {server.allowedTools.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            Only {server.allowedTools.join(", ")}
          </span>
        ) : null}
        {check ? <McpServerCheckNote check={check} /> : null}
      </div>
    </td>
    <td className="py-3 pr-3 align-top">
      <code className="block max-w-56 truncate font-mono text-xs" title={server.url}>
        {server.url}
      </code>
    </td>
    <td className="py-3 pr-3 align-top">
      {server.headerNames.length === 0 ? (
        <span className="text-xs text-muted-foreground">None</span>
      ) : (
        <div className="flex flex-wrap gap-1">
          {server.headerNames.map((name) => (
            <code key={name} className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
              {name}
            </code>
          ))}
        </div>
      )}
    </td>
    <td className="py-3 pr-3 align-top">
      {mayManage ? (
        <Switch
          checked={server.enabled}
          disabled={toggling}
          aria-label={`${server.name} on for agents`}
          onCheckedChange={onToggle}
        />
      ) : (
        <Badge variant="secondary">{server.enabled ? "On" : "Off"}</Badge>
      )}
    </td>
    <td className="py-3 text-right align-top">
      {mayManage ? (
        <div className="flex justify-end gap-1">
          <Button type="button" variant="ghost" size="xs" loading={checking} onClick={onCheck}>
            Check<span className="sr-only"> {server.name}</span>
          </Button>
          <Button type="button" variant="ghost" size="xs" onClick={onRemove}>
            Remove<span className="sr-only"> {server.name}</span>
          </Button>
        </div>
      ) : null}
    </td>
  </tr>
);

const SERVER_COLUMNS = [
  { label: "Server" },
  { label: "URL" },
  { label: "Headers" },
  { label: "On" },
  { label: "Actions", srOnly: true },
];

const pendingOn = (mutation: {
  isPending: boolean;
  variables: { mcpServer: string } | undefined;
}) => (mutation.isPending ? mutation.variables?.mcpServer : undefined);

/**
 * The MCP servers the workspace's agents may use. Every member sees them (never a header's
 * value); owners and admins add, check, turn off and remove them.
 */
export const McpServerList = () => {
  const workspace = useWorkspaceSlug();
  const mayManage = roleReaches(useWorkspaceRole(), "admin");
  const [adding, setAdding] = useState(false);
  const [checks, setChecks] = useState<ReadonlyMap<string, McpServerCheck>>(new Map());
  const { data } = useSuspenseQuery(orpc.mcpServers.list.queryOptions({ input: { workspace } }));

  const noteCheck = (server: string, check: McpServerCheck) => {
    setChecks((previous) => new Map(previous).set(server, check));
  };

  const check = useMutation(
    orpc.mcpServers.check.mutationOptions({
      meta: { writesNothing: true },
      onSuccess: ({ check: found }, { mcpServer }) => {
        noteCheck(mcpServer, found);
      },
    }),
  );

  const update = useMutation(
    orpc.mcpServers.update.mutationOptions({
      onSuccess: ({ check: found, server }) => {
        noteCheck(server.id, found);
        toast.success(`“${server.name}” turned ${server.enabled ? "on" : "off"}`);
      },
    }),
  );

  const remove = useMutation(
    orpc.mcpServers.delete.mutationOptions({
      onSuccess: () => {
        toast.success("MCP server removed");
      },
    }),
  );

  const confirmRemove = (server: McpServer) => {
    alertDialog.open(`Remove “${server.name}”?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          await remove.mutateAsync({ mcpServer: server.id, workspace });
        },
        variant: "destructive",
      },
      description:
        "Agents lose its tools from their next step, and automations that use it go on without it. Its headers go with it.",
    });
  };

  const { servers } = data;

  return (
    <div className="flex flex-col gap-4">
      {mayManage ? (
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setAdding(true);
            }}
          >
            <PlusIcon />
            Add MCP server
          </Button>
        </div>
      ) : null}
      {servers.length === 0 ? (
        <EmptyNote icon={ServerIcon}>
          No MCP servers yet. Add one to give agents tools beyond the CRM, such as GitHub or your
          docs.
        </EmptyNote>
      ) : (
        <SettingsTable columns={SERVER_COLUMNS}>
          {servers.map((server) => (
            <ServerRow
              key={server.id}
              check={checks.get(server.id)}
              checking={pendingOn(check) === server.id}
              mayManage={mayManage}
              server={server}
              toggling={pendingOn(update) === server.id}
              onCheck={() => {
                check.mutate({ mcpServer: server.id, workspace });
              }}
              onRemove={() => {
                confirmRemove(server);
              }}
              onToggle={(enabled) => {
                update.mutate({ enabled, mcpServer: server.id, workspace });
              }}
            />
          ))}
        </SettingsTable>
      )}
      {mayManage ? (
        <AddMcpServerDialog open={adding} onOpenChange={setAdding} onChecked={noteCheck} />
      ) : (
        <AdminOnlyNote>
          Only workspace owners and admins can add, check and remove MCP servers.
        </AdminOnlyNote>
      )}
    </div>
  );
};
