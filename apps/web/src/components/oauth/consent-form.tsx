"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { Scope } from "@repo/contract/access";
import { roleCeiling, SCOPE_INFOS, scopeReaches, scopesUpTo } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import type { AppIdentity as ConnectingApp } from "@repo/contract/oauth/connected-apps-schema";
import { authClient } from "@/auth/auth-client";
import { ScopePicker } from "@/components/scopes/scope-picker";
import { ROLE_LABELS } from "@/components/team/team-labels";

import { AppIdentity } from "./app-identity";
import { denyConnection, oauthErrorMessage } from "./oauth-steps";

interface ConsentFormProps {
  app: ConnectingApp;
  /** Whether the app asked to stay connected (refresh tokens). */
  offlineAccess: boolean;
  redirectTo: string;
  /** The workspace scopes the app asked for, lowest first. */
  requested: readonly Scope[];
  /** The workspace the grant is for, and the person's role there. */
  workspace: { id: string; name: string; role: MemberRole };
}

/**
 * What the app may do in the workspace: one of the scopes it asked for, within the person's role
 * there (a member never sees admin). The highest it asked for below admin is picked to start;
 * admin is opt-in. Allow sends the picked scope with the ones it includes that the app asked for
 * (the provider grants only what was asked), with the page's signed query, which names the
 * workspace: the server refuses a scope above the person's role there, or a consent for a
 * workspace they aren't a member of.
 */
export const ConsentForm = ({
  app,
  offlineAccess,
  redirectTo,
  requested,
  workspace,
}: ConsentFormProps) => {
  const ceiling = roleCeiling(workspace.role);
  const offered = SCOPE_INFOS.filter(
    (info) => requested.includes(info.id) && scopeReaches(ceiling, info.id),
  );
  const asksAboveRole = requested.some((scope) => !scopeReaches(ceiling, scope));
  const [scope, setScope] = useState<Scope | null>(
    offered.findLast((info) => info.id !== "admin")?.id ?? offered[0]?.id ?? null,
  );
  // Stays busy once answered: the browser is on its way back to the app.
  const [answering, setAnswering] = useState(false);

  const allow = async (allowed: Scope) => {
    setAnswering(true);
    const granted = scopesUpTo(allowed).filter((level) => requested.includes(level));
    const { error } = await authClient.oauth2.consent({
      accept: true,
      scope: [...granted, ...(offlineAccess ? ["offline_access"] : [])].join(" "),
    });
    if (error) {
      setAnswering(false);
      toast.error(oauthErrorMessage(error));
    }
  };

  const deny = async () => {
    setAnswering(true);
    const refused = await denyConnection();
    if (refused) {
      setAnswering(false);
      toast.error(refused);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-balance">
          Connect {app.name} to {workspace.name}
        </h1>
        <AppIdentity app={app} redirectTo={redirectTo} />
        <p className="text-sm text-balance text-muted-foreground">
          It will act as you, with your role in {workspace.name} ({ROLE_LABELS[workspace.role]}),
          and only do what you allow here.
        </p>
      </div>
      <div className="flex flex-col gap-5 text-left">
        {scope === null ? null : (
          <ScopePicker
            legend="What it can do"
            offered={offered}
            scope={scope}
            onChange={setScope}
          />
        )}
        {asksAboveRole ? (
          <p className="text-xs text-muted-foreground">Only owners and admins can allow Admin.</p>
        ) : null}
        {offlineAccess ? (
          <p className="text-xs text-muted-foreground">
            It stays connected until you disconnect it in Settings → AI &amp; agents.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <Button
          loading={answering}
          disabled={scope === null}
          onClick={async () => {
            if (scope !== null) {
              await allow(scope);
            }
          }}
        >
          Allow
        </Button>
        <Button variant="ghost" disabled={answering} onClick={deny}>
          Deny
        </Button>
      </div>
    </div>
  );
};
