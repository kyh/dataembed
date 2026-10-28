"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { WorkspaceMembership } from "@repo/contract/workspace/workspace-schema";
import type { AppIdentity as ConnectingApp } from "@repo/contract/oauth/connected-apps-schema";
import { authClient } from "@/auth/auth-client";
import { ROLE_LABELS } from "@/components/team/team-labels";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { AppIdentity } from "./app-identity";
import { denyConnection, oauthErrorMessage } from "./oauth-steps";

interface WorkspacePickerProps {
  app: ConnectingApp;
  redirectTo: string;
  /** The person's workspaces; the browser's current one is preselected. */
  workspaces: readonly WorkspaceMembership[];
}

/**
 * Which workspace the app connects to. Picking it doesn't switch the browser's workspace: the
 * pick is stored for this authorization only, and the next step is the consent page.
 */
export const WorkspacePicker = ({ app, redirectTo, workspaces }: WorkspacePickerProps) => {
  const [picked, setPicked] = useState(
    workspaces.find((workspace) => workspace.current)?.id ?? workspaces[0]?.id ?? "",
  );
  // Stays busy once the pick is stored: the browser is on its way to the next step.
  const [leaving, setLeaving] = useState(false);
  const pick = useMutation(orpc.connectedApps.pickWorkspace.mutationOptions());

  const proceed = async () => {
    try {
      await pick.mutateAsync({ workspace: picked });
    } catch (error) {
      showError(error instanceof Error ? error : "Couldn't pick that workspace.");
      return;
    }
    setLeaving(true);
    const { error } = await authClient.oauth2.continue({ postLogin: true });
    if (error) {
      setLeaving(false);
      toast.error(oauthErrorMessage(error));
    }
  };

  const cancel = async () => {
    setLeaving(true);
    const refused = await denyConnection();
    if (refused) {
      setLeaving(false);
      toast.error(refused);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-balance">
          Connect {app.name} to a workspace
        </h1>
        <AppIdentity app={app} redirectTo={redirectTo} />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm text-muted-foreground">
          It will work in the workspace you pick, as you, with your role there.
        </legend>
        {workspaces.map((workspace) => (
          <label
            key={workspace.id}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm",
              picked === workspace.id && "border-primary bg-accent",
            )}
          >
            <input
              type="radio"
              name="workspace"
              value={workspace.id}
              checked={picked === workspace.id}
              onChange={() => setPicked(workspace.id)}
              className="accent-primary"
            />
            <span className="min-w-0 flex-1 truncate font-medium">{workspace.name}</span>
            <span className="text-xs text-muted-foreground">{ROLE_LABELS[workspace.role]}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-2">
        <Button loading={pick.isPending || leaving} disabled={picked === ""} onClick={proceed}>
          Continue
        </Button>
        <Button variant="ghost" disabled={pick.isPending || leaving} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
};
