"use client";

import type { Scope } from "@repo/contract/access";
import { roleCeiling, SCOPE_INFOS, scopeReaches, scopesUpTo } from "@repo/contract/access";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { AppIdentity as ConnectingApp } from "@repo/contract/connected-app/connected-app-schema";
import type { Workspace } from "@repo/contract/workspace/workspace-schema";
import { Button } from "@repo/ui/components/button";
import { useState } from "react";

import { ScopePicker } from "#/components/scopes/scope-picker.tsx";
import { ROLE_LABELS } from "#/components/workspace/role-labels.ts";

import { AppIdentity } from "./app-identity.tsx";
import { useOAuthAnswer } from "./use-oauth-answer.ts";

interface ConsentFormProps {
  app: ConnectingApp;
  /** Whether the app asked to stay connected (refresh tokens). */
  offlineAccess: boolean;
  redirectTo: string;
  requested: readonly Scope[];
  /** The signed-in account that would connect, so a person tricked into another account sees it. */
  account: string;
  workspace: Pick<Workspace, "name" | "role">;
}

/**
 * Admin is opt-in. Allow also sends the asked-for scopes the picked one includes: the provider
 * grants only what was asked. The server refuses a scope above the person's role.
 */
export const ConsentForm = ({
  account,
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

  const { send, sending } = useOAuthAnswer();

  const allow = (allowed: Scope) => {
    const granted = scopesUpTo(allowed).filter((level) => requested.includes(level));
    send({
      kind: "allow",
      scope: [...granted, ...(offlineAccess ? ["offline_access"] : [])].join(" "),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-medium tracking-tight text-balance">
          Connect {app.name} to {workspace.name}
        </h1>
        <AppIdentity app={app} redirectTo={redirectTo} />
        <p className="text-sm text-balance text-muted-foreground">
          It will act as you, with your role in {workspace.name} ({ROLE_LABELS[workspace.role]}),
          and only do what you allow here.
        </p>
        <p className="text-sm text-muted-foreground">
          Signed in as <span className="text-foreground [overflow-wrap:anywhere]">{account}</span>
        </p>
      </div>
      <div className="flex flex-col gap-5 text-left">
        {scope === null ? null : (
          <ScopePicker
            disabled={sending !== null}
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
            It stays connected until you disconnect it in {AI_SETTINGS_LOCATION}.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <Button
          loading={sending === "allow"}
          disabled={sending !== null || scope === null}
          onClick={() => {
            if (scope !== null) {
              allow(scope);
            }
          }}
        >
          Allow
        </Button>
        <Button
          variant="ghost"
          loading={sending === "deny"}
          disabled={sending !== null}
          onClick={() => {
            send({ kind: "deny" });
          }}
        >
          Deny
        </Button>
      </div>
    </div>
  );
};
