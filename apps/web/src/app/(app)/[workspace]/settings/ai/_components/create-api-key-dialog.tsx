"use client";

import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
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
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import type { Scope } from "@repo/contract/access";
import { DEFAULT_KEY_SCOPE, roleCeiling, SCOPE_INFOS, scopeReaches } from "@repo/contract/access";
import { createApiKeyInput } from "@repo/contract/ai/ai-schema";
import { contractRule } from "@/components/forms/contract-rule";
import { ScopePicker } from "@/components/scopes/scope-picker";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { CodeSnippet } from "@/components/app/code-snippet";
import { claudeCodeCommand } from "@/lib/agent/connect-snippets";

const EXPIRY_OPTIONS = [
  { days: null, label: "Never" },
  { days: 7, label: "In 7 days" },
  { days: 30, label: "In 30 days" },
  { days: 90, label: "In 90 days" },
  { days: 365, label: "In a year" },
] as const;

type ExpiryLabel = (typeof EXPIRY_OPTIONS)[number]["label"];

const EXPIRY_CHOICES = EXPIRY_OPTIONS.map((option) => ({
  label: option.label,
  value: option.label,
}));

interface ApiKeyDraft {
  expiry: ExpiryLabel;
  name: string;
  scope: Scope;
}

const NO_KEY: ApiKeyDraft = { expiry: "Never", name: "", scope: DEFAULT_KEY_SCOPE };

const keyName = contractRule(createApiKeyInput.shape.name, "Enter a name.");

/** The token, shown once, with the Claude Code command already filled in. */
const CreatedKey = ({ origin, token }: { origin: string; token: string }) => (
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

/** Name a key, pick its scope and expiry; then show its token once. */
export const CreateApiKeyDialog = ({ onOpenChange, open, origin }: CreateApiKeyDialogProps) => {
  const workspace = useWorkspaceSlug();
  const role = useSuspenseQuery({
    ...orpc.workspace.get.queryOptions({ input: { workspace } }),
    select: (summary) => summary.workspace.role,
  }).data;
  const offered = SCOPE_INFOS.filter((info) => scopeReaches(roleCeiling(role), info.id));
  // The dialog shows a failure next to its button.
  const create = useMutation(orpc.apiKeys.create.mutationOptions({ meta: { errorToast: false } }));
  const form = useAppForm({
    defaultValues: NO_KEY,
    onSubmit: ({ value }) => {
      const days = EXPIRY_OPTIONS.find((option) => option.label === value.expiry)?.days ?? null;
      create.mutate({
        expiresInDays: days ?? undefined,
        name: value.name.trim(),
        scope: value.scope,
        workspace,
      });
    },
  });

  const close = (next: boolean) => {
    // Its token is shown only in the answer: closing while the key is being made would lose it.
    if (!next && create.isPending) {
      return;
    }
    onOpenChange(next);
    if (!next) {
      form.reset();
      create.reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] sm:max-w-lg"
        showCloseButton={!create.isPending}
      >
        {create.status === "success" ? (
          <div className="flex min-h-0 min-w-0 flex-col gap-6">
            <DialogHeader>
              <DialogTitle>“{create.data.apiKey.name}” is ready</DialogTitle>
              <DialogDescription>
                Use it as a bearer token at /api/mcp or /api/v1.
              </DialogDescription>
            </DialogHeader>
            <CreatedKey origin={origin} token={create.data.token} />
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
              void form.handleSubmit();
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
                <form.AppField name="name" validators={{ onChange: keyName }}>
                  {(field) => (
                    <field.TextField label="Name" maxLength={80} placeholder="Claude Code" />
                  )}
                </form.AppField>
                <form.Field name="scope">
                  {(field) => (
                    <ScopePicker
                      legend="What it can do"
                      offered={offered}
                      scope={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </form.Field>
                <form.AppField name="expiry">
                  {(field) => (
                    <field.SelectField
                      label="Expires"
                      options={EXPIRY_CHOICES}
                      triggerClassName="w-48"
                    />
                  )}
                </form.AppField>
                {create.error ? <FieldError>{create.error.message}</FieldError> : null}
              </FieldGroup>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={create.isPending}
                onClick={() => close(false)}
              >
                Cancel
              </Button>
              <form.Subscribe selector={(state) => state.values.name.trim().length > 0}>
                {(named) => (
                  <Button type="submit" disabled={!named} loading={create.isPending}>
                    Create key
                  </Button>
                )}
              </form.Subscribe>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
