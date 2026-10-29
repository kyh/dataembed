"use client";

import { useId, useState } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";

import { collapseDisplayText, workspaceNameProblem } from "@repo/contract/workspace/display-name";

import { useCreateWorkspace } from "./use-workspace-mutations";
import { WORKSPACE_NAME_TOO_LONG } from "./workspace-name";

interface CreateWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Name a new workspace; it opens once created, with People, Companies and Deals to start. */
export const CreateWorkspaceDialog = ({ onOpenChange, open }: CreateWorkspaceDialogProps) => {
  const nameId = useId();
  const [name, setName] = useState("");
  const create = useCreateWorkspace();
  // Stays busy after success: the new workspace is opening.
  const busy = create.isPending || create.isSuccess;

  const close = (next: boolean) => {
    if (busy) {
      return;
    }
    onOpenChange(next);
    if (!next) {
      setName("");
      create.reset();
    }
  };

  // Saved as the server stores it: whitespace runs collapsed, ends trimmed.
  const normalized = collapseDisplayText(name);
  const problem = workspaceNameProblem(normalized);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid min-w-0 gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (problem === null) {
              create.mutate({ name: normalized });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Create a workspace</DialogTitle>
            <DialogDescription>
              You&apos;ll be its owner. It starts with People, Companies and Deals, and you can
              invite people once it&apos;s open.
            </DialogDescription>
          </DialogHeader>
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
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={problem !== null} loading={busy}>
              Create workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
