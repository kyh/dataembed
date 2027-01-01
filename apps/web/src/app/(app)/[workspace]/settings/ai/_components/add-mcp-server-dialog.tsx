"use client";

import { createMcpServerInput } from "@repo/contract/mcp-server/mcp-server-schema";
import { Button } from "@repo/ui/components/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { z } from "zod";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { orpc } from "#/orpc/client.ts";

import type { McpServerCheck } from "./mcp-server-check-note.tsx";
import { McpServerCheckNote } from "./mcp-server-check-note.tsx";

interface HeaderDraft {
  name: string;
  value: string;
}

interface McpServerDraft {
  allowedTools: string;
  description: string;
  headers: HeaderDraft[];
  name: string;
  url: string;
}

const NO_SERVER: McpServerDraft = {
  allowedTools: "",
  description: "",
  headers: [{ name: "Authorization", value: "" }],
  name: "",
  url: "",
};

const serverName = contractRule(
  createMcpServerInput.shape.name,
  "Lowercase letters, digits and hyphens, starting with a letter (not dataembed or eve).",
);

const serverUrl = contractRule(createMcpServerInput.shape.url, "Enter an http or https URL.");

const serverDescription = contractRule(
  createMcpServerInput.shape.description,
  "Say what it reaches, in at most 500 characters.",
);

const headerName = z
  .string()
  .refine(
    (typed) =>
      typed.trim() === "" ||
      createMcpServerInput.shape.headers.safeParse({ [typed.trim()]: "-" }).success,
    "Letters, digits and hyphens.",
  );

const headersOf = (rows: readonly HeaderDraft[]) =>
  Object.fromEntries(
    rows.flatMap((row) =>
      row.name.trim() === "" || row.value === "" ? [] : [[row.name.trim(), row.value]],
    ),
  );

const toolsOf = (typed: string) =>
  typed
    .split(",")
    .map((tool) => tool.trim())
    .filter((tool) => tool !== "");

const repeatedHeader = (rows: readonly HeaderDraft[]) => {
  const names = rows.flatMap((row) => {
    const name = row.name.trim().toLowerCase();

    return name === "" ? [] : [name];
  });

  return names.find((name, index) => names.indexOf(name) !== index) ?? null;
};

const ready = (draft: McpServerDraft) =>
  draft.name.trim() !== "" &&
  draft.url.trim() !== "" &&
  draft.description.trim() !== "" &&
  repeatedHeader(draft.headers) === null;

interface AddMcpServerDialogProps {
  /** What connecting to the new server found, for its row. */
  onChecked: (server: string, check: McpServerCheck) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Name an MCP server, give its address and headers; then say what connecting to it found. */
export const AddMcpServerDialog = ({ onChecked, onOpenChange, open }: AddMcpServerDialogProps) => {
  const workspace = useWorkspaceSlug();

  const create = useMutation(
    orpc.mcpServers.create.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ check, server }) => {
        onChecked(server.id, check);
      },
    }),
  );

  const form = useAppForm({
    defaultValues: NO_SERVER,
    onSubmit: ({ value }) => {
      create.mutate({
        allowedTools: toolsOf(value.allowedTools),
        description: value.description.trim(),
        headers: headersOf(value.headers),
        name: value.name.trim(),
        url: value.url.trim(),
        workspace,
      });
    },
  });

  const busy = create.isPending;

  return (
    <FormDialog
      className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] sm:max-w-lg"
      formClassName="flex min-h-0 flex-col"
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      onClose={() => {
        form.reset();
        create.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title="Add an MCP server"
      description="The copilot and AI jobs get its tools; an automation only when it names it. Its headers are sealed and never shown again."
      submit={
        <form.Subscribe selector={(state) => ready(state.values)}>
          {(filled) => (
            <Button type="submit" disabled={!filled} loading={busy}>
              Add server
            </Button>
          )}
        </form.Subscribe>
      }
      done={
        create.status === "success" ? (
          <div className="flex min-h-0 min-w-0 flex-col gap-6">
            <DialogHeader>
              <DialogTitle>“{create.data.server.name}” is added</DialogTitle>
              <DialogDescription>
                Agents reach its tools as {create.data.server.name}__&lt;tool&gt;.
              </DialogDescription>
            </DialogHeader>
            <McpServerCheckNote check={create.data.check} className="text-sm" />
            <DialogFooter>
              <DialogClose render={<Button type="button" />}>Done</DialogClose>
            </DialogFooter>
          </div>
        ) : null
      }
    >
      <div className="-mx-6 min-h-0 overflow-y-auto px-6">
        <FieldGroup>
          <form.AppField name="name" validators={{ onChange: serverName }}>
            {(field) => (
              <field.TextField
                label="Name"
                maxLength={31}
                placeholder="github"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
              />
            )}
          </form.AppField>
          <form.AppField name="url" validators={{ onChange: serverUrl }}>
            {(field) => (
              <field.TextField
                label="URL"
                type="url"
                placeholder="https://mcp.example.com/mcp"
                description="Its streamable HTTP endpoint."
                spellCheck={false}
                disabled={busy}
              />
            )}
          </form.AppField>
          <form.AppField name="description" validators={{ onChange: serverDescription }}>
            {(field) => (
              <field.TextareaField
                label="Description"
                maxLength={500}
                placeholder="Our GitHub issues and pull requests."
                description="What it reaches, for agents choosing its tools."
                textareaClassName="min-h-16 resize-y"
                disabled={busy}
              />
            )}
          </form.AppField>
          <form.Field name="headers" mode="array">
            {(headers) => (
              <fieldset className="flex min-w-0 flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">Headers</legend>
                {headers.state.value.map((_, index) => (
                  <div key={index} className="flex min-w-0 items-start gap-2">
                    <form.AppField
                      name={`headers[${index}].name`}
                      validators={{ onChange: headerName }}
                    >
                      {(field) => (
                        <field.TextField
                          label={`Header ${index + 1} name`}
                          labelClassName="sr-only"
                          className="w-2/5"
                          placeholder="Authorization"
                          autoCapitalize="off"
                          autoComplete="off"
                          spellCheck={false}
                          disabled={busy}
                        />
                      )}
                    </form.AppField>
                    <form.AppField name={`headers[${index}].value`}>
                      {(field) => (
                        <field.TextField
                          label={`Header ${index + 1} value`}
                          labelClassName="sr-only"
                          className="flex-1"
                          type="password"
                          placeholder="Bearer …"
                          autoComplete="off"
                          disabled={busy}
                        />
                      )}
                    </form.AppField>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove header ${index + 1}`}
                      disabled={busy}
                      onClick={() => {
                        headers.removeValue(index);
                      }}
                    >
                      <XIcon />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="w-fit"
                  disabled={busy || headers.state.value.length >= 10}
                  onClick={() => {
                    headers.pushValue({ name: "", value: "" });
                  }}
                >
                  <PlusIcon data-icon="inline-start" />
                  Add header
                </Button>
                <p className="text-xs text-muted-foreground">
                  Sent with every request. A row without a value is left out.
                </p>
              </fieldset>
            )}
          </form.Field>
          <form.AppField name="allowedTools">
            {(field) => (
              <field.TextField
                label="Allowed tools"
                placeholder="search_issues, get_issue"
                description="Comma-separated. Leave empty to give agents all of its tools."
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(state) => repeatedHeader(state.values.headers)}>
            {(repeated) =>
              repeated === null ? null : (
                <FieldError>Each header is given once: {repeated} is there twice.</FieldError>
              )
            }
          </form.Subscribe>
          {create.error ? <FieldError>{create.error.message}</FieldError> : null}
        </FieldGroup>
      </div>
    </FormDialog>
  );
};
