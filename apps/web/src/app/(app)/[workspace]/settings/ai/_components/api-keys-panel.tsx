"use client";

import { useState } from "react";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { KeyRoundIcon, PlusIcon } from "lucide-react";
import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { ApiKey } from "@repo/contract/ai/ai-schema";
import { isLiveKey } from "@repo/contract/ai/ai-schema";
import type { Allowance } from "@repo/contract/approval/approval-schema";
import { TimeAgo } from "@/components/app/time-ago";
import { AllowanceList, useAllowancesOf } from "@/components/approvals/allowance-list";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { ScopeBadge } from "@/components/scopes/scope-badge";
import { EmptyNote, SettingsTable } from "@/components/settings/settings-table";
import { orpc } from "@/orpc/client";

import { CreateApiKeyDialog } from "./create-api-key-dialog";

const DEAD_NOTES = {
  creator_left: "Its creator left the workspace",
} as const satisfies Record<Extract<ApiKey, { status: "dead" }>["reason"], string>;

const StatusNote = ({ badge, note }: { badge: string; note?: string }) => (
  <span className="flex flex-wrap items-center gap-1.5">
    <Badge variant="secondary">{badge}</Badge>
    {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
  </span>
);

/** The status the server read for it: no clock here. */
const KeyStatus = ({ apiKey }: { apiKey: ApiKey }) => {
  switch (apiKey.status) {
    case "active": {
      return apiKey.expiresAt ? (
        <span className="text-xs text-muted-foreground">
          Expires {formatPinnedDate(apiKey.expiresAt)}
        </span>
      ) : null;
    }
    case "paused": {
      return <StatusNote badge="Paused" note="Its creator is suspended" />;
    }
    case "dead": {
      return <StatusNote badge="Unusable" note={DEAD_NOTES[apiKey.reason]} />;
    }
    case "expired": {
      return <StatusNote badge="Expired" />;
    }
    case "revoked": {
      return <StatusNote badge="Revoked" />;
    }
    default: {
      return apiKey satisfies never;
    }
  }
};

/** Its allowances only while it can act: one that can't never uses them. */
const KeyRow = ({
  allowances,
  apiKey,
  onRevoke,
}: {
  allowances: readonly Allowance[];
  apiKey: ApiKey;
  onRevoke: () => void;
}) => {
  const live = isLiveKey(apiKey.status);
  return (
    <tr
      className={cn(
        "border-b last:border-0",
        apiKey.status !== "active" && "text-muted-foreground",
      )}
    >
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col gap-1">
          <span className="font-medium">{apiKey.name}</span>
          <code className="font-mono text-xs text-muted-foreground">{apiKey.prefix}</code>
          <KeyStatus apiKey={apiKey} />
          {live ? <AllowanceList agentName={apiKey.name} allowances={allowances} /> : null}
        </div>
      </td>
      <td className="py-3 pr-3 align-top">
        <ScopeBadge scope={apiKey.scope} />
      </td>
      <td className="py-3 pr-3 align-top whitespace-nowrap">
        {apiKey.lastUsedAt ? <TimeAgo value={apiKey.lastUsedAt} /> : "Never"}
      </td>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col">
          <TimeAgo value={apiKey.createdAt} className="whitespace-nowrap" />
          {apiKey.createdByName ? (
            <span className="text-xs text-muted-foreground">by {apiKey.createdByName}</span>
          ) : null}
          {apiKey.issuedByName ? (
            <span className="text-xs text-muted-foreground">issued by {apiKey.issuedByName}</span>
          ) : null}
        </div>
      </td>
      <td className="py-3 text-right align-top">
        {live ? (
          <Button type="button" variant="ghost" size="xs" onClick={onRevoke}>
            Revoke<span className="sr-only"> {apiKey.name}</span>
          </Button>
        ) : null}
      </td>
    </tr>
  );
};

const KEY_COLUMNS = [
  { label: "Key" },
  { label: "Scope" },
  { label: "Last used" },
  { label: "Created" },
  { label: "Actions", srOnly: true },
];

/** The workspace's API keys: who made them, what they may do, when they were last used. */
export const ApiKeysPanel = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  const [creating, setCreating] = useState(false);
  const keys = useSuspenseQuery(orpc.apiKeys.list.queryOptions({ input: { workspace } }));
  const allowances = useAllowancesOf("api_key");
  const revoke = useMutation(
    orpc.apiKeys.revoke.mutationOptions({
      onSuccess: ({ apiKey }) => {
        toast.success(`“${apiKey.name}” revoked`);
      },
    }),
  );

  const confirmRevoke = (apiKey: ApiKey) => {
    alertDialog.open(`Revoke “${apiKey.name}”?`, {
      action: {
        label: "Revoke",
        onClick: async () => {
          await revoke.mutateAsync({ key: apiKey.id, workspace });
        },
        variant: "destructive",
      },
      description:
        "Agents and scripts using it, and any keys it made, stop working at once. Changes they already made are kept.",
    });
  };

  const list = keys.data.apiKeys;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">API keys</h3>
        <Button type="button" size="sm" onClick={() => setCreating(true)}>
          <PlusIcon />
          Create API key
        </Button>
      </div>
      {list.length === 0 ? (
        <EmptyNote icon={KeyRoundIcon}>
          No API keys yet. Create one for each agent or script, so you can revoke them one by one.
        </EmptyNote>
      ) : (
        <SettingsTable columns={KEY_COLUMNS}>
          {list.map((apiKey) => (
            <KeyRow
              key={apiKey.id}
              allowances={allowances.get(apiKey.id) ?? []}
              apiKey={apiKey}
              onRevoke={() => confirmRevoke(apiKey)}
            />
          ))}
        </SettingsTable>
      )}
      <CreateApiKeyDialog open={creating} onOpenChange={setCreating} origin={origin} />
    </div>
  );
};
