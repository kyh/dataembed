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
import { TimeAgo } from "@/components/app/time-ago";
import { EmptyNote, SettingsTable } from "@/components/settings/settings-table";
import { orpc } from "@/orpc/client";

import { CreateApiKeyDialog } from "./create-api-key-dialog";

const isExpired = (key: ApiKey, now: number) =>
  key.expiresAt !== null && Date.parse(key.expiresAt) <= now;

const KeyState = ({ apiKey, now }: { apiKey: ApiKey; now: number }) => {
  if (apiKey.revokedAt) {
    return <Badge variant="secondary">Revoked</Badge>;
  }
  if (isExpired(apiKey, now)) {
    return <Badge variant="secondary">Expired</Badge>;
  }
  return apiKey.expiresAt ? (
    <span className="text-xs text-muted-foreground">
      Expires {formatPinnedDate(apiKey.expiresAt)}
    </span>
  ) : null;
};

const KeyRow = ({
  apiKey,
  now,
  onRevoke,
}: {
  apiKey: ApiKey;
  now: number;
  onRevoke: () => void;
}) => {
  const inactive = apiKey.revokedAt !== null || isExpired(apiKey, now);
  return (
    <tr className={cn("border-b last:border-0", inactive && "text-muted-foreground")}>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col gap-1">
          <span className="font-medium">{apiKey.name}</span>
          <code className="font-mono text-xs text-muted-foreground">{apiKey.prefix}</code>
          <KeyState apiKey={apiKey} now={now} />
        </div>
      </td>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-wrap gap-1">
          {apiKey.scopes.map((scope) => (
            <Badge key={scope} variant="outline" className="font-mono font-normal">
              {scope}
            </Badge>
          ))}
        </div>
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
        {apiKey.revokedAt ? null : (
          <Button type="button" variant="ghost" size="xs" onClick={onRevoke}>
            Revoke<span className="sr-only"> {apiKey.name}</span>
          </Button>
        )}
      </td>
    </tr>
  );
};

const KEY_COLUMNS = [
  { label: "Key" },
  { label: "Scopes" },
  { label: "Last used" },
  { label: "Created" },
  { label: "Actions", srOnly: true },
];

/** The workspace's API keys: who made them, what they may do, when they were last used. */
export const ApiKeysPanel = ({ origin }: { origin: string }) => {
  const [creating, setCreating] = useState(false);
  const keys = useSuspenseQuery(orpc.apiKeys.list.queryOptions({ input: {} }));
  // Expiry is judged as of when the list was loaded (expiry is in days; this keeps render pure).
  const now = keys.dataUpdatedAt;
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
          await revoke.mutateAsync({ key: apiKey.id });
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
              apiKey={apiKey}
              now={now}
              onRevoke={() => confirmRevoke(apiKey)}
            />
          ))}
        </SettingsTable>
      )}
      <CreateApiKeyDialog open={creating} onOpenChange={setCreating} origin={origin} />
    </div>
  );
};
