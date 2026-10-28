"use client";

import { Checkbox } from "@repo/ui/components/checkbox";

import type { Scope, ScopeInfo } from "@repo/contract/access";
import { isAdminScope, SCOPE_IDS, SCOPES } from "@repo/contract/access";

/** The scopes every member may grant: what a key or an app does with records and the schema. */
export const STANDARD_SCOPES = SCOPES.filter((scope) => !isAdminScope(scope.id));
/** The opt-in admin permissions: off until someone ticks them. */
export const ADMIN_SCOPES = SCOPES.filter((scope) => isAdminScope(scope.id));

interface ScopeChoicesProps {
  /** Shown under the legend. */
  description?: string;
  legend: string;
  onChange: (scopes: Scope[]) => void;
  /** The scopes this group offers. */
  offered: readonly ScopeInfo[];
  /** Every scope ticked, in any group. */
  scopes: readonly Scope[];
}

/**
 * One group of scope checkboxes, each with its label, id and what it allows: the API key dialog's
 * and the OAuth consent page's. Ticking keeps the contract's order.
 */
export const ScopeChoices = ({
  description,
  legend,
  offered,
  onChange,
  scopes,
}: ScopeChoicesProps) => (
  <fieldset className="flex flex-col gap-2.5">
    <legend className="mb-2 text-sm font-medium">{legend}</legend>
    {description ? <p className="-mt-1 text-xs text-muted-foreground">{description}</p> : null}
    {offered.map((scope) => {
      const id = `scope-${scope.id}`;
      return (
        <div key={scope.id} className="flex items-start gap-2.5">
          <Checkbox
            id={id}
            className="mt-0.5"
            aria-describedby={`${id}-description`}
            checked={scopes.includes(scope.id)}
            onCheckedChange={(checked) =>
              onChange(
                checked
                  ? SCOPE_IDS.filter((known) => known === scope.id || scopes.includes(known))
                  : scopes.filter((known) => known !== scope.id),
              )
            }
          />
          <div className="flex flex-col gap-0.5 text-sm">
            <label htmlFor={id} className="font-medium">
              {scope.label}{" "}
              <code className="font-mono text-xs text-muted-foreground">{scope.id}</code>
            </label>
            <span id={`${id}-description`} className="text-xs text-muted-foreground">
              {scope.description}
            </span>
          </div>
        </div>
      );
    })}
  </fieldset>
);
