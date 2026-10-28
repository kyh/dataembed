"use client";

import { useState } from "react";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { Scope } from "@repo/contract/access";
import { canGrantScope, isAdminScope, roleReaches } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import type { AppIdentity as ConnectingApp } from "@repo/contract/oauth/connected-apps-schema";
import { authClient } from "@/auth/auth-client";
import { ADMIN_SCOPES, ScopeChoices, STANDARD_SCOPES } from "@/components/scopes/scope-choices";
import { ROLE_LABELS } from "@/components/team/team-labels";

import { AppIdentity } from "./app-identity";
import { denyConnection, oauthErrorMessage } from "./oauth-steps";

interface ConsentFormProps {
  app: ConnectingApp;
  /** Whether the app asked to stay connected (refresh tokens). */
  offlineAccess: boolean;
  redirectTo: string;
  /** The workspace scopes the app asked for. */
  requested: readonly Scope[];
  /** The workspace the grant is for, and the person's role there. */
  workspace: { id: string; name: string; role: MemberRole };
}

/**
 * What the app may do in the workspace. The standard scopes it asked for start ticked; the admin
 * permissions start unticked, each with what it allows, and only those the person's role there may
 * grant are offered (a member sees none). Allow sends exactly the ticked scopes, with the
 * workspace this page showed: the server refuses a consent for another workspace, or with a scope
 * above the person's role.
 */
export const ConsentForm = ({
  app,
  offlineAccess,
  redirectTo,
  requested,
  workspace,
}: ConsentFormProps) => {
  const standard = STANDARD_SCOPES.filter((scope) => requested.includes(scope.id));
  const admin = ADMIN_SCOPES.filter(
    (scope) => requested.includes(scope.id) && canGrantScope(workspace.role, scope.id),
  );
  const asksForAdmin = requested.some((scope) => isAdminScope(scope));
  const [scopes, setScopes] = useState<Scope[]>(standard.map((scope) => scope.id));
  // Stays busy once answered: the browser is on its way back to the app.
  const [answering, setAnswering] = useState(false);

  const allow = async () => {
    setAnswering(true);
    const { error } = await authClient.oauth2.consent({
      accept: true,
      fetchOptions: { headers: { [WORKSPACE_HEADER]: workspace.id } },
      scope: [...scopes, ...(offlineAccess ? ["offline_access"] : [])].join(" "),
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
        {standard.length > 0 ? (
          <ScopeChoices
            legend="What it can do"
            offered={standard}
            scopes={scopes}
            onChange={setScopes}
          />
        ) : null}
        {admin.length > 0 ? (
          <ScopeChoices
            legend="Admin permissions"
            description="Off unless you turn them on: they let the app change the workspace the way you can as an owner or admin."
            offered={admin}
            scopes={scopes}
            onChange={setScopes}
          />
        ) : null}
        {asksForAdmin && !roleReaches(workspace.role, "admin") ? (
          <p className="text-xs text-muted-foreground">
            Only owners and admins can allow admin permissions.
          </p>
        ) : null}
        {offlineAccess ? (
          <p className="text-xs text-muted-foreground">
            It stays connected until you disconnect it in Settings → AI &amp; agents.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <Button loading={answering} disabled={scopes.length === 0} onClick={allow}>
          Allow
        </Button>
        <Button variant="ghost" disabled={answering} onClick={deny}>
          Deny
        </Button>
      </div>
    </div>
  );
};
