"use client";

import type { Allowance } from "@repo/contract/allowance/allowance-schema";
import type { ConnectedApp } from "@repo/contract/connected-app/connected-app-schema";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { BadgeCheckIcon, PlugIcon } from "lucide-react";
import { toast } from "sonner";

import { TimeAgo } from "#/components/app/time-ago.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { ScopeBadge } from "#/components/scopes/scope-badge.tsx";
import { EmptyNote, SettingsTable } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

import { AllowanceList, useAllowancesOf } from "./allowance-list.tsx";

const AppName = ({ app }: { app: ConnectedApp }) => (
  <div className="flex flex-col gap-1">
    <span className="font-medium">{app.appName}</span>
    {app.verifiedDomain !== null && app.verifiedDomain !== "" ? (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <BadgeCheckIcon className="size-3.5 text-emerald-600" aria-hidden="true" />
        {app.verifiedDomain}
      </span>
    ) : (
      <Badge variant="secondary" className="w-fit">
        Unverified
      </Badge>
    )}
  </div>
);

const AppRow = ({
  allowances,
  app,
  onRevoke,
}: {
  allowances: readonly Allowance[];
  app: ConnectedApp;
  onRevoke: () => void;
}) => (
  <tr className="border-b last:border-0">
    <td className="py-3 pr-3 align-top">
      <div className="flex flex-col gap-1">
        <AppName app={app} />
        <AllowanceList agentName={app.appName} allowances={allowances} />
      </div>
    </td>
    <td className="py-3 pr-3 align-top">
      <div className="flex flex-col">
        <span>{app.yours ? "You" : app.personName}</span>
        {app.yours ? null : (
          <span className="text-xs text-muted-foreground">{app.personEmail}</span>
        )}
      </div>
    </td>
    <td className="py-3 pr-3 align-top">
      <ScopeBadge scope={app.scope} />
    </td>
    <td className="py-3 pr-3 align-top whitespace-nowrap">
      {app.lastUsedAt !== null && app.lastUsedAt !== "" ? (
        <TimeAgo value={app.lastUsedAt} />
      ) : (
        "Never"
      )}
    </td>
    <td className="py-3 pr-3 align-top whitespace-nowrap">
      <TimeAgo value={app.createdAt} />
    </td>
    <td className="py-3 text-right align-top">
      <Button type="button" variant="ghost" size="xs" onClick={onRevoke}>
        Disconnect<span className="sr-only"> {app.appName}</span>
      </Button>
    </td>
  </tr>
);

const APP_COLUMNS = [
  { label: "App" },
  { label: "Acts for" },
  { label: "Scope" },
  { label: "Last used" },
  { label: "Connected" },
  { label: "Actions", srOnly: true },
];

/**
 * The apps connected over OAuth (MCP clients people signed in from): yours, or for owners and
 * admins everyone's, with what each may do. Disconnecting one ends its access at once, with the
 * API keys it made.
 */
export const ConnectedAppList = () => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(orpc.connectedApps.list.queryOptions({ input: { workspace } }));
  const { apps } = data;
  const allowances = useAllowancesOf("connected_app");

  const revoke = useMutation(
    orpc.connectedApps.revoke.mutationOptions({
      onSuccess: () => {
        toast.success("App disconnected");
      },
    }),
  );

  const confirmRevoke = (app: ConnectedApp) => {
    alertDialog.open(`Disconnect ${app.appName}?`, {
      action: {
        label: "Disconnect",
        onClick: async () => {
          await revoke.mutateAsync({ app: app.id, workspace });
        },
        variant: "destructive",
      },
      description: `It stops working at once${app.yours ? "" : ` for ${app.personName}`}, and so do the API keys it made. Changes it already made are kept; connecting it again asks for consent anew.`,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-(length:--ui-text) font-medium text-muted-foreground">Connected apps</h3>
      {apps.length === 0 ? (
        <EmptyNote icon={PlugIcon}>
          No apps connected yet. Add the MCP URL below to an app and sign in.
        </EmptyNote>
      ) : (
        <SettingsTable columns={APP_COLUMNS}>
          {apps.map((app) => (
            <AppRow
              key={app.id}
              allowances={allowances.get(app.id) ?? []}
              app={app}
              onRevoke={() => {
                confirmRevoke(app);
              }}
            />
          ))}
        </SettingsTable>
      )}
    </div>
  );
};
