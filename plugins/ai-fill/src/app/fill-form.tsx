"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { AI_FILL_PROMPT_MAX_CHARS } from "@repo/contract/field/field-schema";
import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { ReadFallback, useHost, useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { readStateOf, unreadable } from "@repo/plugin-sdk/read-state";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { FieldLabel, Field as FormField } from "@repo/ui/components/field";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useAppForm } from "@repo/ui/lib/form";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { ReactNode } from "react";

const fillable = (field: Field) => field.writable.update && !field.hidden;

type FillPick = { field: Field; kind: "column" } | { fields: readonly Field[]; kind: "records" };

interface FieldPickerProps {
  fields: readonly Field[];
  chosen: Field | null;
  disabled: boolean;
  onChoose: (fieldId: string | null) => void;
}

const FieldPicker = ({ fields, chosen, disabled, onChoose }: FieldPickerProps) => {
  const id = useId();

  return (
    <FormField>
      <FieldLabel htmlFor={id}>Field</FieldLabel>
      <ItemSelect
        id={id}
        className="w-full"
        disabled={disabled}
        items={fields.map((field) => ({ label: field.label, value: field.id }))}
        placeholder="Choose a field…"
        value={chosen?.id ?? null}
        onValueChange={onChoose}
      />
    </FormField>
  );
};

const PROMPT_HELP =
  "AI researches each record, on the web when it needs to, and keeps its sources with every value it writes. It leaves a value empty rather than guess.";

interface OnlyEmptyFieldProps {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  plural: string;
}

const OnlyEmptyField = ({ checked, disabled, onChange, plural }: OnlyEmptyFieldProps) => {
  const id = useId();

  return (
    <FormField orientation="horizontal">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => {
          onChange(next);
        }}
      />
      <FieldLabel htmlFor={id}>Only the {plural} where it is empty</FieldLabel>
    </FormField>
  );
};

const FormNotice = ({ children, onCancel }: { children: ReactNode; onCancel: () => void }) => (
  <div className="flex flex-col gap-5">
    <div className="text-sm text-muted-foreground">{children}</div>
    <div className="flex justify-end">
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  </div>
);

interface FillFieldsFormProps extends Pick<
  ActionFormProps,
  "onCancel" | "onSubmit" | "submitting"
> {
  pick: FillPick;
  plural: string;
}

const FillFieldsForm = ({ onCancel, onSubmit, pick, plural, submitting }: FillFieldsFormProps) => {
  const { orpc, slug } = useHost();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const mayEditFields = useMayCallOnceKnown(["fields", "update"]);
  const saving = useMutation(orpc.fields.update.mutationOptions());

  const chosen =
    pick.kind === "column"
      ? pick.field
      : (pick.fields.find((candidate) => candidate.id === chosenId) ?? null);

  const saved = chosen?.config.ai?.prompt ?? "";
  const busy = submitting || saving.isPending;

  const form = useAppForm({
    defaultValues: { onlyEmpty: true, prompt: saved },
    onSubmit: ({ value }) => {
      const prompt = value.prompt.trim();

      if (chosen === null || prompt === "" || busy) {
        return;
      }

      if (mayEditFields && prompt !== saved) {
        saving.mutate({
          field: chosen.id,
          config: { ai: { prompt } },
          object: chosen.objectId,
          workspace: slug,
        });
      }

      onSubmit(
        pick.kind === "column"
          ? { onlyEmpty: value.onlyEmpty, prompt }
          : { field: chosen.id, prompt },
      );
    },
  });

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {pick.kind === "records" ? (
        <FieldPicker fields={pick.fields} chosen={chosen} disabled={busy} onChoose={setChosenId} />
      ) : null}
      <form.AppField name="prompt">
        {(field) => (
          <field.TextareaField
            label={`What should AI write in ${chosen?.label ?? "it"}?`}
            description={
              mayEditFields
                ? `${PROMPT_HELP} The prompt is saved on the field for the next fill.`
                : PROMPT_HELP
            }
            textareaClassName="min-h-28 resize-y"
            maxLength={AI_FILL_PROMPT_MAX_CHARS}
            placeholder="The company's industry, in two or three words"
            disabled={busy}
          />
        )}
      </form.AppField>
      {pick.kind === "column" ? (
        <form.Field name="onlyEmpty">
          {(field) => (
            <OnlyEmptyField
              checked={field.state.value}
              disabled={busy}
              plural={plural}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <form.Subscribe selector={(state) => state.values.prompt.trim() !== ""}>
          {(written) => (
            <Button type="submit" disabled={chosen === null || !written || busy} loading={busy}>
              Fill with AI
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};

export const FillForm = ({
  action,
  object,
  onCancel,
  onSubmit,
  submitting,
  target,
}: ActionFormProps) => {
  const { orpc, slug } = useHost();
  const objectRef = object?.slug ?? target.object;

  const detail = useQuery(
    orpc.objects.get.queryOptions({
      input: objectRef === undefined ? skipToken : { object: objectRef, workspace: slug },
    }),
  );

  const read =
    objectRef === undefined
      ? unreadable("Fill with AI runs on an object's records.")
      : readStateOf(detail);

  if (read.kind !== "ready") {
    return (
      <FormNotice onCancel={onCancel}>
        <ReadFallback read={read} loading={<Skeleton className="h-28 w-full" />} />
      </FormNotice>
    );
  }

  const fields = read.data.fields.filter(fillable);
  const plural = read.data.object.labelPlural.toLowerCase();
  const props = { onCancel, onSubmit, plural, submitting };

  if (action.target === "field") {
    const field = fields.find((candidate) => candidate.id === target.field);

    return field ? (
      <FillFieldsForm {...props} pick={{ field, kind: "column" }} />
    ) : (
      <FormNotice onCancel={onCancel}>This field can&apos;t be filled with AI.</FormNotice>
    );
  }

  return fields.length > 0 ? (
    <FillFieldsForm {...props} pick={{ fields, kind: "records" }} />
  ) : (
    <FormNotice onCancel={onCancel}>
      None of the {read.data.object.labelSingular.toLowerCase()} fields can be filled with AI.
    </FormNotice>
  );
};
