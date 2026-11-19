"use client";

import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";

import type { Scope, ScopeInfo } from "@repo/contract/access";

interface ScopePickerProps {
  /** On the group itself: Base UI's radios ignore a disabled fieldset. */
  disabled?: boolean;
  legend: string;
  onChange: (scope: Scope) => void;
  /** The scopes this picker offers, lowest first. */
  offered: readonly ScopeInfo[];
  scope: Scope;
}

/**
 * The one scope a key or an app gets, each level with its label, id and what it allows: the API
 * key dialog's and the OAuth consent page's. A level includes the ones above it in the list.
 */
export const ScopePicker = ({
  disabled = false,
  legend,
  offered,
  onChange,
  scope,
}: ScopePickerProps) => (
  <fieldset className="flex flex-col">
    <legend className="mb-2 text-sm font-medium">{legend}</legend>
    <RadioGroup<Scope>
      className="gap-2.5"
      disabled={disabled}
      value={scope}
      onValueChange={onChange}
    >
      {offered.map((info) => {
        const id = `scope-${info.id}`;

        return (
          <div key={info.id} className="flex items-start gap-2.5">
            <RadioGroupItem
              id={id}
              value={info.id}
              className="mt-0.5"
              aria-describedby={`${id}-description`}
            />
            <div className="flex flex-col gap-0.5 text-sm">
              <label htmlFor={id} className="font-medium">
                {info.label}{" "}
                <code className="font-mono text-xs text-muted-foreground">{info.id}</code>
              </label>
              <span id={`${id}-description`} className="text-xs text-muted-foreground">
                {info.description}
              </span>
            </div>
          </div>
        );
      })}
    </RadioGroup>
  </fieldset>
);
