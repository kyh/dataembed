"use client";

import { useId, useState } from "react";
import { Button } from "@repo/ui/components/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";

import { collapseDisplayText, workspaceNameProblem } from "@repo/contract/workspace/display-name";

import { useCreateWorkspace } from "./use-workspace-mutations";
import { WORKSPACE_NAME_TOO_LONG } from "./workspace-name";

/**
 * The page a person without a workspace lands on (sign-up couldn't make theirs, or they left or
 * deleted every one): name one, and it opens, with People, Companies and Deals to start.
 */
export const NewWorkspace = () => {
  const nameId = useId();
  const [name, setName] = useState("");
  const create = useCreateWorkspace();
  // Stays busy after success: the new workspace is opening.
  const busy = create.isPending || create.isSuccess;
  // Saved as the server stores it: whitespace runs collapsed, ends trimmed.
  const normalized = collapseDisplayText(name);
  const problem = workspaceNameProblem(normalized);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (problem === null) {
          create.mutate({ name: normalized });
        }
      }}
    >
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Create a workspace</h1>
        <p className="text-sm text-balance text-muted-foreground">
          You&apos;re not in a workspace yet. Make one to start: you&apos;ll be its owner, it comes
          with People, Companies and Deals, and you can invite people once it&apos;s open.
        </p>
      </div>
      <FieldGroup>
        <Field data-invalid={problem === "too-long"}>
          <FieldLabel htmlFor={nameId}>Name</FieldLabel>
          <Input
            id={nameId}
            value={name}
            required
            aria-invalid={problem === "too-long"}
            placeholder="Acme"
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
          {problem === "too-long" ? <FieldError>{WORKSPACE_NAME_TOO_LONG}</FieldError> : null}
        </Field>
        {create.error ? <FieldError>{create.error.message}</FieldError> : null}
      </FieldGroup>
      <Button type="submit" disabled={problem !== null} loading={busy}>
        Create workspace
      </Button>
    </form>
  );
};
