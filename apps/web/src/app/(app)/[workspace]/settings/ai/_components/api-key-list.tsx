"use client";

import type { Allowance } from "@repo/contract/allowance/allowance-schema";
import type { ApiKey } from "@repo/contract/api-key/api-key-schema";
import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { KeyRoundIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { TimeAgo } from "#/components/app/time-ago.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { ScopeBadge } from "#/components/scopes/scope-badge.tsx";
import { EmptyNote, SettingsTable } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

import { AllowanceList, useAllowancesOf } from "./allowance-list.tsx";
import { CreateApiKeyDialog } from "./create-api-key-dialog.tsx";

const DEAD_NOTES = {
  creator_left: "Its creator left the workspace",
} as const satisfies Record<Extract<ApiKey, { status: "dead" }>["reason"], string>;

const StatusNote = ({ badge, note }: { badge: string; note?: string }) => (
  <span className="flex flex-wrap items-center gap-1.5">
    <Badge variant="secondary">{badge}</Badge>
    {note !== undefined && note !== "" ? (
      <span className="text-xs text-muted-foreground">{note}</span>
    ) : null}
  </span>
);

const KeyStatus = ({ apiKey }: { apiKey: ApiKey }) => {
  switch (apiKey.status) {
    case "active": {
      return apiKey.expiresAt !== null && apiKey.expiresAt !== "" ? (
        <span className="text-xs text-muted-foreground">
          Expires {formatPinnedDate(apiKey.expiresAt)}
        </span>
      ) : null;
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

const KeyRow = ({
  allowances,
  apiKey,
  onRevoke,
}: {
  allowances: readonly Allowance[];
  apiKey: ApiKey;
  onRevoke: () => void;
}) => {
  const active = apiKey.status === "active";

  return (
    <tr className={cn("border-b last:border-0", !active && "text-muted-foreground")}>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col gap-1">
          <span className="font-medium">{apiKey.name}</span>
          <code className="font-mono text-xs text-muted-foreground">{apiKey.prefix}</code>
          <KeyStatus apiKey={apiKey} />
          {active ? <AllowanceList agentName={apiKey.name} allowances={allowances} /> : null}
        </div>
      </td>
      <td className="py-3 pr-3 align-top">
        <ScopeBadge scope={apiKey.scope} />
      </td>
      <td className="py-3 pr-3 align-top whitespace-nowrap">
        {apiKey.lastUsedAt !== null && apiKey.lastUsedAt !== "" ? (
          <TimeAgo value={apiKey.lastUsedAt} />
        ) : (
          "Never"
        )}
      </td>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col">
          <TimeAgo value={apiKey.createdAt} className="whitespace-nowrap" />
          {apiKey.createdByName !== null && apiKey.createdByName !== "" ? (
            <span className="text-xs text-muted-foreground">by {apiKey.createdByName}</span>
          ) : null}
          {apiKey.issuedByName !== null && apiKey.issuedByName !== "" ? (
            <span className="text-xs text-muted-foreground">issued by {apiKey.issuedByName}</span>
          ) : null}
        </div>
      </td>
      <td className="py-3 text-right align-top">
        {active ? (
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
export const ApiKeyList = ({ origin }: { origin: string }) => {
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
        <h3 className="text-(length:--ui-text) font-medium text-muted-foreground">API keys</h3>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setCreating(true);
          }}
        >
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
              onRevoke={() => {
                confirmRevoke(apiKey);
              }}
            />
          ))}
        </SettingsTable>
      )}
      <CreateApiKeyDialog open={creating} onOpenChange={setCreating} origin={origin} />
    </div>
  );
};
