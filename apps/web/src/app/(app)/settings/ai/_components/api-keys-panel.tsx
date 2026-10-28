"use client";

import { useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { KeyRoundIcon, PlusIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { ApiKey } from "@repo/contract/ai/ai-schema";
import { TimeAgo } from "@/components/app/time-ago";
import { formatDate } from "@/lib/format";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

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
    <span className="text-xs text-muted-foreground">Expires {formatDate(apiKey.expiresAt)}</span>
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
            Revoke
          </Button>
        )}
      </td>
    </tr>
  );
};

/** The workspace's API keys: who made them, what they may do, when they were last used. */
export const ApiKeysPanel = ({ origin }: { origin: string }) => {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const keys = useSuspenseQuery(orpc.apiKeys.list.queryOptions({ input: {} }));
  // Expiry is judged as of when the list was loaded (expiry is in days; this keeps render pure).
  const now = keys.dataUpdatedAt;
  const revoke = useMutation(
    orpc.apiKeys.revoke.mutationOptions({
      onSuccess: async ({ apiKey }) => {
        toast.success(`“${apiKey.name}” revoked`);
        await queryClient.invalidateQueries({ queryKey: orpc.apiKeys.list.key() });
      },
    }),
  );

  const confirmRevoke = (apiKey: ApiKey) => {
    alertDialog.open(`Revoke “${apiKey.name}”?`, {
      action: {
        label: "Revoke",
        onClick: async () => {
          try {
            await revoke.mutateAsync({ key: apiKey.id });
          } catch (error) {
            showError(error instanceof Error ? error : "Couldn't revoke the key.");
          }
        },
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
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <KeyRoundIcon className="size-5" aria-hidden="true" />
          No API keys yet. Create one for each agent or script, so you can revoke them one by one.
        </div>
      ) : null}
      {list.length > 0 ? (
        <div className="relative min-w-0 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 font-medium">
                  Key
                </th>
                <th scope="col" className="pb-2 font-medium">
                  Scopes
                </th>
                <th scope="col" className="pb-2 font-medium">
                  Last used
                </th>
                <th scope="col" className="pb-2 font-medium">
                  Created
                </th>
                <th scope="col" className="pb-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((apiKey) => (
                <KeyRow
                  key={apiKey.id}
                  apiKey={apiKey}
                  now={now}
                  onRevoke={() => confirmRevoke(apiKey)}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <CreateApiKeyDialog open={creating} onOpenChange={setCreating} origin={origin} />
    </div>
  );
};
