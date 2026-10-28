"use client";

import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { BadgeCheckIcon, PlugIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { ConnectedApp } from "@repo/contract/oauth/connected-apps-schema";
import { TimeAgo } from "@/components/app/time-ago";
import { refreshAfterRefusal } from "@/components/team/team-refusals";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

const AppName = ({ app }: { app: ConnectedApp }) => (
  <div className="flex flex-col gap-1">
    <span className="font-medium">{app.appName}</span>
    {app.verifiedDomain ? (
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

const AppRow = ({ app, onRevoke }: { app: ConnectedApp; onRevoke: () => void }) => (
  <tr className="border-b last:border-0">
    <td className="py-3 pr-3 align-top">
      <AppName app={app} />
    </td>
    <td className="py-3 pr-3 align-top">
      <div className="flex flex-col">
        <span>{app.isYours ? "You" : app.personName}</span>
        {app.isYours ? null : (
          <span className="text-xs text-muted-foreground">{app.personEmail}</span>
        )}
      </div>
    </td>
    <td className="py-3 pr-3 align-top">
      <div className="flex flex-wrap gap-1">
        {app.scopes.map((scope) => (
          <Badge key={scope} variant="outline" className="font-mono font-normal">
            {scope}
          </Badge>
        ))}
      </div>
    </td>
    <td className="py-3 pr-3 align-top whitespace-nowrap">
      {app.lastUsedAt ? <TimeAgo value={app.lastUsedAt} /> : "Never"}
    </td>
    <td className="py-3 pr-3 align-top whitespace-nowrap">
      <TimeAgo value={app.createdAt} />
    </td>
    <td className="py-3 text-right align-top">
      <Button type="button" variant="ghost" size="xs" onClick={onRevoke}>
        Disconnect
      </Button>
    </td>
  </tr>
);

/**
 * The apps connected over OAuth (MCP clients people signed in from): yours, or for owners and
 * admins everyone's, with what each may do. Disconnecting one ends its access at once, with the
 * API keys it made.
 */
export const ConnectedAppsPanel = () => {
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(orpc.connectedApps.list.queryOptions({ input: {} }));
  const { apps } = data;
  const revoke = useMutation(
    orpc.connectedApps.revoke.mutationOptions({
      // Disconnected meanwhile (another tab), or the viewer's role changed: re-read the list.
      onError: refreshAfterRefusal(() =>
        queryClient.invalidateQueries({ queryKey: orpc.connectedApps.list.key() }),
      ),
      onSuccess: async () => {
        toast.success("App disconnected");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.connectedApps.list.key() }),
          // The keys an agent made through the app are revoked with it.
          queryClient.invalidateQueries({ queryKey: orpc.apiKeys.list.key() }),
        ]);
      },
    }),
  );

  const confirmRevoke = (app: ConnectedApp) => {
    alertDialog.open(`Disconnect ${app.appName}?`, {
      action: {
        label: "Disconnect",
        onClick: async () => {
          try {
            await revoke.mutateAsync({ app: app.id });
          } catch (error) {
            showError(error instanceof Error ? error : "Couldn't disconnect the app.");
          }
        },
      },
      description: `It stops working at once${app.isYours ? "" : ` for ${app.personName}`}, and so do the API keys it made. Changes it already made are kept; connecting it again asks for consent anew.`,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-medium">Connected apps</h3>
      {apps.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <PlugIcon className="size-5" aria-hidden="true" />
          No apps connected yet. Add the MCP URL below to an app and sign in.
        </div>
      ) : (
        <div className="relative min-w-0 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  App
                </th>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Acts for
                </th>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Scopes
                </th>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Last used
                </th>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Connected
                </th>
                <th scope="col" className="pb-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <AppRow key={app.id} app={app} onRevoke={() => confirmRevoke(app)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
