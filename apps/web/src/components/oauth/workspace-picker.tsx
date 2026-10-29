"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import { NEW_WORKSPACE_PATH } from "@repo/contract/workspace/workspace-paths";
import type { WorkspaceMembership } from "@repo/contract/workspace/workspace-schema";
import type { AppIdentity as ConnectingApp } from "@repo/contract/oauth/connected-apps-schema";
import { ROLE_LABELS } from "@/components/team/team-labels";

import { AppIdentity } from "./app-identity";
import { denyConnection } from "./oauth-steps";

/** One of the person's workspaces, with the authorization started again for it. */
export interface WorkspaceChoice extends WorkspaceMembership {
  /** The authorization request naming this workspace (`authorizeWithWorkspace`). */
  href: string;
}

interface WorkspacePickerProps {
  app: ConnectingApp;
  redirectTo: string;
  /** The workspace preselected: the one the person used last, by slug. */
  preselected: string | null;
  workspaces: readonly WorkspaceChoice[];
}

/**
 * Which workspace the app connects to. Continuing starts the authorization again, naming the
 * workspace picked: the pick lives in the authorization request (and the consent it leads to),
 * never in the session, so it changes nothing else the person has open.
 */
export const WorkspacePicker = ({
  app,
  preselected,
  redirectTo,
  workspaces,
}: WorkspacePickerProps) => {
  const [picked, setPicked] = useState(
    workspaces.find((workspace) => workspace.slug === preselected)?.slug ??
      workspaces[0]?.slug ??
      "",
  );
  // Stays busy once answered: the browser is on its way to the next step.
  const [leaving, setLeaving] = useState(false);
  const choice = workspaces.find((workspace) => workspace.slug === picked);

  const proceed = () => {
    if (choice) {
      setLeaving(true);
      window.location.assign(choice.href);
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
      {workspaces.length === 0 ? (
        <p className="text-center text-sm text-balance text-muted-foreground">
          You&apos;re not in a workspace yet.{" "}
          <Link
            href={NEW_WORKSPACE_PATH}
            className={cn(buttonVariants({ variant: "link" }), "p-0")}
          >
            Create one
          </Link>
          , then connect {app.name} again.
        </p>
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm text-muted-foreground">
            It will work in the workspace you pick, as you, with your role there.
          </legend>
          {workspaces.map((workspace) => (
            <label
              key={workspace.id}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm",
                picked === workspace.slug && "border-primary bg-accent",
              )}
            >
              <input
                type="radio"
                name="workspace"
                value={workspace.slug}
                checked={picked === workspace.slug}
                onChange={() => setPicked(workspace.slug)}
                className="accent-primary"
              />
              <span className="min-w-0 flex-1 truncate font-medium">{workspace.name}</span>
              <span className="text-xs text-muted-foreground">{ROLE_LABELS[workspace.role]}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-col gap-2">
        {workspaces.length === 0 ? null : (
          <Button loading={leaving} disabled={choice === undefined} onClick={proceed}>
            Continue
          </Button>
        )}
        <Button variant="ghost" disabled={leaving} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
};
