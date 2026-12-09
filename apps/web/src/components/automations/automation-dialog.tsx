"use client";

import type {
  Automation,
  AutomationPeriod,
  AutomationTrigger,
  RecordChangeKind,
} from "@repo/contract/automation/automation-schema";
import {
  AUTOMATION_PERIODS,
  createAutomationInput,
  MAX_AUTOMATION_MCP_SERVERS,
  MAX_AUTOMATION_NAME_CHARS,
  MAX_AUTOMATION_PROMPT_CHARS,
  MAX_TRIGGER_FIELDS,
  RECORD_CHANGES,
} from "@repo/contract/automation/automation-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { PluginSummary } from "@repo/contract/plugin/plugin-schema";
import { pickableProfiles } from "@repo/contract/plugin/plugin-schema";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useAppForm } from "@repo/ui/lib/form";
import { useSelector } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import type { z } from "zod";

import { CodeSnippet } from "#/components/app/code-snippet.tsx";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { orpc } from "#/orpc/client.ts";

import { automationTriggerSummary } from "./automation-trigger-summary.ts";

type TriggerKind = AutomationTrigger["kind"];

type TriggerInput = z.input<typeof createAutomationInput>["trigger"];

interface AutomationDraft {
  mcpServers: string[];
  every: AutomationPeriod;
  fields: string[];
  kind: TriggerKind;
  name: string;
  object: string | null;
  on: RecordChangeKind[];
  profile: string;
  prompt: string;
}

const NO_PROFILE = "none";

const NO_AUTOMATION: AutomationDraft = {
  mcpServers: [],
  every: "day",
  fields: [],
  kind: "records",
  name: "",
  object: null,
  on: ["created"],
  profile: NO_PROFILE,
  prompt: "",
};

const draftOf = (automation: Automation) => {
  const { trigger } = automation;

  return {
    mcpServers: automation.mcpServers.map((server) => server.id),
    every: trigger.kind === "schedule" ? trigger.every : NO_AUTOMATION.every,
    fields: trigger.kind === "records" ? trigger.fields.map((field) => field.id) : [],
    kind: trigger.kind,
    name: automation.name,
    object: trigger.kind === "records" ? (trigger.object?.slug ?? null) : null,
    on: trigger.kind === "records" ? trigger.on : NO_AUTOMATION.on,
    profile: automation.profile ?? NO_PROFILE,
    prompt: automation.prompt,
  } satisfies AutomationDraft;
};

const TRIGGER_KINDS = [
  { label: "When records change", value: "records" },
  { label: "On a schedule", value: "schedule" },
  { label: "When its webhook is called", value: "webhook" },
] as const satisfies readonly { label: string; value: TriggerKind }[];

const PERIODS = AUTOMATION_PERIODS.map((value) => ({ label: `Every ${value}`, value }));

const CHANGE_LABELS = {
  created: "Created",
  deleted: "Deleted",
  updated: "Updated",
} as const satisfies Record<RecordChangeKind, string>;

const CHANGES = RECORD_CHANGES.map((value) => ({ label: CHANGE_LABELS[value], value }));

const automationName = contractRule(createAutomationInput.shape.name, "Enter a name.");

const automationPrompt = contractRule(
  createAutomationInput.shape.prompt,
  `Say what the agent does each run, in at most ${MAX_AUTOMATION_PROMPT_CHARS} characters.`,
);

const triggerOf = (draft: AutomationDraft) => {
  switch (draft.kind) {
    case "records": {
      return draft.object === null || draft.on.length === 0
        ? null
        : ({
            fields: draft.on.includes("updated") ? draft.fields : [],
            kind: "records",
            object: draft.object,
            on: draft.on,
          } satisfies TriggerInput);
    }

    case "schedule": {
      return { every: draft.every, kind: "schedule" } satisfies TriggerInput;
    }

    case "webhook": {
      return { kind: "webhook" } satisfies TriggerInput;
    }

    default: {
      return draft.kind satisfies never;
    }
  }
};

const ready = (draft: AutomationDraft, initial: AutomationDraft | null) =>
  draft.name.trim() !== "" &&
  draft.prompt.trim() !== "" &&
  (triggerOf(draft) !== null || (initial !== null && sameTrigger(initial, draft)));

const toggled = <Value extends string>(values: readonly Value[], value: Value, on: boolean) =>
  on ? [...values, value] : values.filter((kept) => kept !== value);

const CheckList = <Value extends string>({
  disabled,
  legend,
  max,
  note,
  onChange,
  options,
  value,
}: {
  disabled: boolean;
  legend: string;
  max?: number;
  note?: string;
  onChange: (value: Value[]) => void;
  options: readonly { label: string; value: Value }[];
  value: readonly Value[];
}) => (
  <fieldset className="flex min-w-0 flex-col gap-2">
    <legend className="mb-2 text-sm font-medium">{legend}</legend>
    <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
      {options.map((option) => (
        <label key={option.value} className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={value.includes(option.value)}
            disabled={
              disabled ||
              (max !== undefined && value.length >= max && !value.includes(option.value))
            }
            onCheckedChange={(checked) => {
              onChange(toggled(value, option.value, checked));
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
    {note !== undefined && note !== "" ? (
      <p className="text-xs text-muted-foreground">{note}</p>
    ) : null}
  </fieldset>
);

const FieldChoices = ({
  disabled,
  object,
  onChange,
  value,
}: {
  disabled: boolean;
  object: string;
  onChange: (fields: string[]) => void;
  value: readonly string[];
}) => {
  const workspace = useWorkspaceSlug();
  const detail = useQuery(orpc.objects.get.queryOptions({ input: { object, workspace } }));
  const read = readStateOf(detail);

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-16" />} />;
  }

  const live = read.data.fields
    .filter((field) => !field.hidden && hasLiveColumn(field))
    .map((field) => ({ label: field.label, value: field.id }));

  const gone = value
    .filter((id) => !live.some((option) => option.value === id))
    .map((id) => ({ label: "Deleted field: untick it", value: id }));

  const options = [...live, ...gone];

  return (
    <CheckList
      legend="Only updates to these fields"
      note={`None ticked: an update to any field wakes it. At most ${MAX_TRIGGER_FIELDS}.`}
      max={MAX_TRIGGER_FIELDS}
      disabled={disabled}
      options={options}
      value={value}
      onChange={onChange}
    />
  );
};

const curlOf = (url: string, secret: string) =>
  [
    `curl -X POST ${url} \\`,
    `  -H "Authorization: Bearer ${secret}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"event": "example"}'`,
  ].join("\n");

const CreatedHook = ({ secret, url }: { secret: string; url: string }) => (
  <div className="flex min-w-0 flex-col gap-4">
    <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      Copy the secret now. It isn&apos;t shown again; if you lose it, delete the automation and make
      another.
    </p>
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">Webhook URL</p>
      <CodeSnippet code={url} label="Copy the webhook URL" />
    </div>
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">Secret</p>
      <CodeSnippet code={secret} label="Copy the webhook secret" />
    </div>
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">Call it</p>
      <CodeSnippet code={curlOf(url, secret)} label="Copy the curl command" />
      <p className="text-xs text-muted-foreground">
        What you send reaches the next run as data, with the time it came.
      </p>
    </div>
  </div>
);

const COPY = {
  edit: {
    description:
      "Changes apply from its next run. A changed trigger drops the changes waiting for it.",
    done: "is saved",
    hookNote: "It keeps its URL and secret.",
    submit: "Save changes",
  },
  new: {
    description:
      "The agent runs its prompt each time, as you, with at most write scope. Runs are AI use the workspace pays for.",
    done: "is on",
    hookNote: "Its URL and secret show once it's saved.",
    submit: "Create automation",
  },
} as const;

const fieldsOf = (value: AutomationDraft, workspace: string) => ({
  mcpServers: value.mcpServers,
  name: value.name.trim(),
  prompt: value.prompt.trim(),
  workspace,
});

const profileOf = (value: AutomationDraft) => (value.profile === NO_PROFILE ? null : value.profile);

const updatedObjectOf = (draft: AutomationDraft) =>
  draft.kind === "records" && draft.on.includes("updated") ? draft.object : null;

const profileOptionsOf = (
  listed: { plugins: readonly PluginSummary[] } | undefined,
  picked: string,
) => {
  const options = pickableProfiles(listed?.plugins ?? []).map((profile) => ({
    label: `${profile.title} · ${profile.plugin}`,
    value: profile.id,
  }));

  return options.length === 0 && picked === NO_PROFILE
    ? null
    : [{ label: "No profile", value: NO_PROFILE }, ...options];
};

const triggerFields = ({ every, fields, kind, object, on }: AutomationDraft) =>
  JSON.stringify({ every, fields, kind, object, on });

const sameTrigger = (before: AutomationDraft, after: AutomationDraft) =>
  triggerFields(before) === triggerFields(after);

const initialDraft = (editing: Automation | undefined, presetObject: string | undefined) =>
  editing === undefined ? { ...NO_AUTOMATION, object: presetObject ?? null } : draftOf(editing);

const titleOf = (editing: Automation | undefined) =>
  editing === undefined ? "New automation" : `Change “${editing.name}”`;

const SavedAutomation = ({
  saved,
  verb,
}: {
  saved: { automation: Automation; hookSecret: string | null };
  verb: string;
}) => {
  const { automation, hookSecret } = saved;

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-6">
      <DialogHeader>
        <DialogTitle>
          “{automation.name}” {verb}
        </DialogTitle>
        <DialogDescription>
          {automation.trigger.kind === "webhook"
            ? "It runs each time another service calls its webhook with the secret."
            : `${automationTriggerSummary(automation.trigger)}, the agent runs its prompt.`}
        </DialogDescription>
      </DialogHeader>
      {automation.trigger.kind === "webhook" && hookSecret !== null ? (
        <div className="-mx-6 min-h-0 overflow-y-auto px-6">
          <CreatedHook secret={hookSecret} url={automation.trigger.url} />
        </div>
      ) : null}
      <DialogFooter>
        <DialogClose render={<Button type="button" />}>Done</DialogClose>
      </DialogFooter>
    </div>
  );
};

interface AutomationDialogProps {
  /** The automation to change; none makes a new one. */
  editing?: Automation;
  /** A new automation's object slug, when it is made from that object's page. */
  presetObject?: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Make an automation, or change one: what it does, what wakes it, which MCP servers it may use.
 * A new webhook's secret shows once. Mount it keyed on its target, so each opening starts fresh.
 */
export const AutomationDialog = ({
  editing,
  onOpenChange,
  open,
  presetObject,
}: AutomationDialogProps) => {
  const workspace = useWorkspaceSlug();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const servers = useQuery(orpc.mcpServers.list.queryOptions({ input: { workspace } }));
  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace } }));

  const create = useMutation(
    orpc.automations.create.mutationOptions({ meta: { errorToast: false } }),
  );

  const update = useMutation(
    orpc.automations.update.mutationOptions({ meta: { errorToast: false } }),
  );

  const save = editing === undefined ? create : update;
  const copy = COPY[editing === undefined ? "new" : "edit"];

  const initial = initialDraft(editing, presetObject);

  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) => {
      const trigger = triggerOf(value);

      if (editing !== undefined && sameTrigger(initial, value)) {
        update.mutate({
          ...fieldsOf(value, workspace),
          automationId: editing.id,
          profile: profileOf(value),
        });

        return;
      }

      if (trigger === null) {
        return;
      }

      if (editing === undefined) {
        create.mutate({
          ...fieldsOf(value, workspace),
          profile: profileOf(value) ?? undefined,
          trigger,
        });

        return;
      }

      update.mutate({
        ...fieldsOf(value, workspace),
        automationId: editing.id,
        profile: profileOf(value),
        trigger,
      });
    },
  });

  const draft = useSelector(form.store, (state) => state.values);
  const busy = save.isPending;

  const updatedObject = updatedObjectOf(draft);

  const objectOptions = (objects.data?.objects ?? [])
    .filter((listed) => !listed.missing)
    .map((listed) => ({ label: listed.labelPlural, value: listed.slug }));

  const serverOptions = (servers.data?.servers ?? []).map((server) => ({
    label: server.enabled ? server.name : `${server.name} (off)`,
    value: server.id,
  }));

  const profileOptions = profileOptionsOf(plugins.data, draft.profile);
  const created = save.status === "success" ? save.data : null;

  return (
    <FormDialog
      className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] sm:max-w-lg"
      formClassName="flex min-h-0 flex-col"
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      onClose={() => {
        form.reset();
        save.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title={titleOf(editing)}
      description={copy.description}
      submit={
        <Button
          type="submit"
          disabled={!ready(draft, editing === undefined ? null : initial)}
          loading={busy}
        >
          {copy.submit}
        </Button>
      }
      done={created ? <SavedAutomation saved={created} verb={copy.done} /> : null}
    >
      <div className="-mx-6 min-h-0 overflow-y-auto px-6">
        <FieldGroup>
          <form.AppField name="name" validators={{ onChange: automationName }}>
            {(field) => (
              <field.TextField
                label="Name"
                maxLength={MAX_AUTOMATION_NAME_CHARS}
                placeholder="Research new companies"
                disabled={busy}
              />
            )}
          </form.AppField>
          <form.AppField name="prompt" validators={{ onChange: automationPrompt }}>
            {(field) => (
              <field.TextareaField
                label="Prompt"
                maxLength={MAX_AUTOMATION_PROMPT_CHARS}
                placeholder="Look each new company up on the web and fill in its industry and size."
                textareaClassName="min-h-28 resize-y"
                disabled={busy}
              />
            )}
          </form.AppField>
          <form.AppField name="kind">
            {(field) => <field.SelectField label="Runs" options={TRIGGER_KINDS} disabled={busy} />}
          </form.AppField>
          {draft.kind === "records" ? (
            <>
              <form.AppField
                name="object"
                listeners={{
                  onChange: () => {
                    form.setFieldValue("fields", []);
                  },
                }}
              >
                {(field) => (
                  <field.SelectField
                    label="Object"
                    options={objectOptions}
                    placeholder="Choose an object"
                    disabled={busy}
                  />
                )}
              </form.AppField>
              <form.Field name="on">
                {(field) => (
                  <CheckList
                    legend="When its records are"
                    disabled={busy}
                    options={CHANGES}
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
              {updatedObject === null ? null : (
                <form.Field name="fields">
                  {(field) => (
                    <FieldChoices
                      disabled={busy}
                      object={updatedObject}
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </form.Field>
              )}
            </>
          ) : null}
          {draft.kind === "schedule" ? (
            <form.AppField name="every">
              {(field) => (
                <field.SelectField
                  label="How often"
                  options={PERIODS}
                  disabled={busy}
                  triggerClassName="w-48"
                />
              )}
            </form.AppField>
          ) : null}
          {draft.kind === "webhook" ? (
            <p className="text-sm text-muted-foreground">
              {editing?.trigger.kind === "webhook" ? COPY.edit.hookNote : COPY.new.hookNote} What a
              call sends reaches the next run as data.
            </p>
          ) : null}
          {profileOptions === null ? null : (
            <form.AppField name="profile">
              {(field) => (
                <field.SelectField
                  label="Profile"
                  description="What its runs are told about how to work. It never changes their tools."
                  options={profileOptions}
                  disabled={busy}
                />
              )}
            </form.AppField>
          )}
          {serverOptions.length > 0 ? (
            <form.Field name="mcpServers">
              {(field) => (
                <CheckList
                  legend="MCP servers it may use"
                  note={`None ticked: only dataembed's own tools. At most ${MAX_AUTOMATION_MCP_SERVERS}.`}
                  max={MAX_AUTOMATION_MCP_SERVERS}
                  disabled={busy}
                  options={serverOptions}
                  value={field.state.value}
                  onChange={field.handleChange}
                />
              )}
            </form.Field>
          ) : null}
          {save.error ? <FieldError>{save.error.message}</FieldError> : null}
        </FieldGroup>
      </div>
    </FormDialog>
  );
};
