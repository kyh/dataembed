"use client";

import type { ActionTarget } from "@repo/contract/action/action-schema";
import type { Field } from "@repo/contract/field/field-schema";
import { AI_FILL_PROMPT_MAX_CHARS } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { useHost, useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { FieldLabel, Field as FormField } from "@repo/ui/components/field";
import { ItemSelect } from "@repo/ui/components/item-select";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

const fillable = (field: Field) => field.writable.update && !field.hidden;

const useFillField = (object: CrmObject | null, target: ActionTarget) => {
  const { orpc, slug } = useHost();
  const objectRef = object?.slug ?? target.object ?? "";

  const detail = useQuery({
    ...orpc.objects.get.queryOptions({ input: { object: objectRef, workspace: slug } }),
    enabled: objectRef !== "",
  });

  const [chosenId, setChosenId] = useState<string | null>(target.field ?? null);
  const fields = detail.data?.fields.filter(fillable) ?? [];
  const chosen = fields.find((candidate) => candidate.id === chosenId) ?? null;

  return { chosen, choose: setChosenId, fields };
};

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

export const FillForm = ({
  action,
  object,
  onCancel,
  onSubmit,
  submitting,
  target,
}: ActionFormProps) => {
  const { orpc, slug } = useHost();
  const { chosen, choose, fields } = useFillField(object, target);
  const mayEditFields = useMayCallOnceKnown(["fields", "update"]);
  const saving = useMutation(orpc.fields.update.mutationOptions());

  const forColumn = action.target === "field";
  const saved = chosen?.config.ai?.prompt ?? "";
  const busy = submitting || saving.isPending;
  const plural = (object?.labelPlural ?? "records").toLowerCase();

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

      onSubmit(forColumn ? { onlyEmpty: value.onlyEmpty, prompt } : { field: chosen.id, prompt });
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
      {forColumn ? null : (
        <FieldPicker fields={fields} chosen={chosen} disabled={busy} onChoose={choose} />
      )}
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
      {forColumn ? (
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
