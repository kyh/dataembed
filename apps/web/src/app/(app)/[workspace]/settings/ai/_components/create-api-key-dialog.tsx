"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import type { Scope } from "@repo/contract/access";
import { canGrantScope, DEFAULT_KEY_SCOPES } from "@repo/contract/access";
import { ADMIN_SCOPES, ScopeChoices, STANDARD_SCOPES } from "@/components/scopes/scope-choices";
import { orpc } from "@/orpc/react";

import { CodeSnippet } from "@/components/app/code-snippet";
import { claudeCodeCommand } from "./connect-snippets";

const EXPIRY_OPTIONS = [
  { days: null, label: "Never" },
  { days: 7, label: "In 7 days" },
  { days: 30, label: "In 30 days" },
  { days: 90, label: "In 90 days" },
  { days: 365, label: "In a year" },
] as const;

type ExpiryLabel = (typeof EXPIRY_OPTIONS)[number]["label"];

/** The token, shown once, with the Claude Code command already filled in. */
const CreatedKey = ({ origin, token }: { origin: string; token: string }) => (
  // `min-w-0`: the dialog is a grid, and a long token must scroll rather than widen it.
  <div className="flex min-w-0 flex-col gap-4">
    <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      Copy the key now. It isn&apos;t stored anywhere you can see it again; if you lose it, revoke
      it and create another.
    </p>
    <CodeSnippet code={token} label="Copy the API key" />
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">Add it to Claude Code</p>
      <CodeSnippet code={claudeCodeCommand(origin, token)} label="Copy the Claude Code command" />
    </div>
  </div>
);

interface CreateApiKeyDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** The app's origin, for the ready-to-paste MCP command. */
  origin: string;
}

/** Name a key, pick its scopes and expiry; then show its token once. */
export const CreateApiKeyDialog = ({ onOpenChange, open, origin }: CreateApiKeyDialogProps) => {
  const queryClient = useQueryClient();
  const nameId = useId();
  const expiryId = useId();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>([...DEFAULT_KEY_SCOPES]);
  // Only owners and admins open this dialog; the owner-only scope is offered to owners alone.
  const role = useSuspenseQuery({
    ...orpc.workspace.get.queryOptions({ input: {} }),
    select: (summary) => summary.workspace.role,
  }).data;
  const adminScopes = ADMIN_SCOPES.filter((scope) => canGrantScope(role, scope.id));
  const [expiry, setExpiry] = useState<ExpiryLabel>("Never");
  const create = useMutation(
    orpc.apiKeys.create.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.apiKeys.list.key() }),
    }),
  );

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setName("");
      setScopes([...DEFAULT_KEY_SCOPES]);
      setExpiry("Never");
      create.reset();
    }
  };

  const days = EXPIRY_OPTIONS.find((option) => option.label === expiry)?.days ?? null;
  const token = create.data?.token ?? null;

  return (
    <Dialog open={open} onOpenChange={close}>
      {/* Capped to the viewport: the scopes scroll, the title and buttons stay in view. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] sm:max-w-lg">
        {token ? (
          <div className="flex min-h-0 min-w-0 flex-col gap-6">
            <DialogHeader>
              <DialogTitle>“{create.data?.apiKey.name}” is ready</DialogTitle>
              <DialogDescription>
                Use it as a bearer token at /api/mcp or /api/v1.
              </DialogDescription>
            </DialogHeader>
            <CreatedKey origin={origin} token={token} />
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="flex min-h-0 min-w-0 flex-col gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate({ expiresInDays: days ?? undefined, name: name.trim(), scopes });
            }}
          >
            <DialogHeader>
              <DialogTitle>Create an API key</DialogTitle>
              <DialogDescription>
                For an external agent or script. Everything it changes is recorded under the
                key&apos;s name.
              </DialogDescription>
            </DialogHeader>
            <div className="-mx-6 min-h-0 overflow-y-auto px-6">
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor={nameId}>Name</FieldLabel>
                  <Input
                    id={nameId}
                    value={name}
                    maxLength={80}
                    placeholder="Claude Code"
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
                <ScopeChoices
                  legend="What it can do"
                  offered={STANDARD_SCOPES}
                  scopes={scopes}
                  onChange={setScopes}
                />
                <ScopeChoices
                  legend="Admin permissions"
                  description="Off unless you turn them on: they let the key change the workspace the way an owner or admin can."
                  offered={adminScopes}
                  scopes={scopes}
                  onChange={setScopes}
                />
                <Field>
                  <FieldLabel htmlFor={expiryId}>Expires</FieldLabel>
                  <Select
                    value={expiry}
                    onValueChange={(next) => {
                      const option = EXPIRY_OPTIONS.find((candidate) => candidate.label === next);
                      if (option) {
                        setExpiry(option.label);
                      }
                    }}
                  >
                    <SelectTrigger id={expiryId} className="w-48">
                      <SelectValue>{expiry}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {EXPIRY_OPTIONS.map((option) => (
                        <SelectItem key={option.label} value={option.label}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                {create.error ? <FieldError>{create.error.message}</FieldError> : null}
              </FieldGroup>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={name.trim().length === 0 || scopes.length === 0}
                loading={create.isPending}
              >
                Create key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
