"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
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

import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import { API_KEY_SCOPES } from "@repo/contract/ai/ai-schema";
import { orpc } from "@/orpc/react";

import { CodeSnippet } from "./code-snippet";
import { claudeCodeCommand, DEFAULT_SCOPES, SCOPE_DESCRIPTIONS } from "./connect-snippets";

const EXPIRY_OPTIONS = [
  { days: null, label: "Never" },
  { days: 7, label: "In 7 days" },
  { days: 30, label: "In 30 days" },
  { days: 90, label: "In 90 days" },
  { days: 365, label: "In a year" },
] as const;

type ExpiryLabel = (typeof EXPIRY_OPTIONS)[number]["label"];

const ScopeChoices = ({
  onChange,
  scopes,
}: {
  onChange: (scopes: ApiKeyScope[]) => void;
  scopes: readonly ApiKeyScope[];
}) => (
  <fieldset className="flex flex-col gap-2.5">
    <legend className="mb-2 text-sm font-medium">What it can do</legend>
    {API_KEY_SCOPES.map((scope) => {
      const id = `scope-${scope}`;
      return (
        <div key={scope} className="flex items-start gap-2.5">
          <Checkbox
            id={id}
            className="mt-0.5"
            aria-describedby={`${id}-description`}
            checked={scopes.includes(scope)}
            onCheckedChange={(checked) =>
              onChange(
                checked
                  ? API_KEY_SCOPES.filter((known) => known === scope || scopes.includes(known))
                  : scopes.filter((known) => known !== scope),
              )
            }
          />
          <div className="flex flex-col gap-0.5 text-sm">
            <label htmlFor={id} className="font-medium">
              {SCOPE_DESCRIPTIONS[scope].label}{" "}
              <code className="font-mono text-xs text-muted-foreground">{scope}</code>
            </label>
            <span id={`${id}-description`} className="text-xs text-muted-foreground">
              {SCOPE_DESCRIPTIONS[scope].description}
            </span>
          </div>
        </div>
      );
    })}
  </fieldset>
);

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
  const [scopes, setScopes] = useState<ApiKeyScope[]>([...DEFAULT_SCOPES]);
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
      setScopes([...DEFAULT_SCOPES]);
      setExpiry("Never");
      create.reset();
    }
  };

  const days = EXPIRY_OPTIONS.find((option) => option.label === expiry)?.days ?? null;
  const token = create.data?.token ?? null;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        {token ? (
          <>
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
          </>
        ) : (
          <form
            className="grid gap-6"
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
              <ScopeChoices scopes={scopes} onChange={setScopes} />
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
