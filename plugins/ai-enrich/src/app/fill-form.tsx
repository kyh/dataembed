"use client";

import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { AI_FILL_PROMPT_MAX_CHARS } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ActionTarget } from "@repo/contract/plugin/plugin-schema";
import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { useHost, useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Field, FieldDescription, FieldLabel } from "@repo/ui/components/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Textarea } from "@repo/ui/components/textarea";
import { useAppForm } from "@repo/ui/lib/form";

const fillable = (attribute: Attribute) => attribute.writable.update && !attribute.isHidden;

/** The fields of the action's object AI can fill, and the one chosen (a column's own at first). */
const useFillField = (object: CrmObject | null, target: ActionTarget) => {
  const { orpc, slug } = useHost();
  const objectRef = object?.id ?? target.object ?? "";
  const schema = useQuery({
    ...orpc.objects.get.queryOptions({ input: { object: objectRef, workspace: slug } }),
    enabled: objectRef !== "",
  });
  const [chosenId, setChosenId] = useState<string | null>(target.attributeId ?? null);
  const attributes = schema.data?.attributes.filter(fillable) ?? [];
  const attribute = attributes.find((candidate) => candidate.id === chosenId) ?? null;
  return { attribute, attributes, choose: setChosenId };
};

interface FieldPickerProps {
  attributes: readonly Attribute[];
  chosen: Attribute | null;
  disabled: boolean;
  onChoose: (attributeId: string | null) => void;
}

const FieldPicker = ({ attributes, chosen, disabled, onChoose }: FieldPickerProps) => {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Field</FieldLabel>
      <Select value={chosen?.id ?? null} onValueChange={onChoose} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Choose a field…">{chosen?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {attributes.map((attribute) => (
            <SelectItem key={attribute.id} value={attribute.id}>
              {attribute.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
};

interface PromptFieldProps {
  disabled: boolean;
  fieldLabel: string;
  onChange: (prompt: string) => void;
  saves: boolean;
  value: string;
}

const PromptField = ({ disabled, fieldLabel, onChange, saves, value }: PromptFieldProps) => {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>What should AI write in {fieldLabel}?</FieldLabel>
      <Textarea
        id={id}
        className="min-h-28 resize-y"
        value={value}
        maxLength={AI_FILL_PROMPT_MAX_CHARS}
        placeholder="The company's industry, in two or three words"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-help`}
      />
      <FieldDescription id={`${id}-help`}>
        AI researches each record, on the web when it needs to, and keeps its sources with every
        value it writes. It leaves a value empty rather than guess.
        {saves ? " The prompt is saved on the field for the next fill." : null}
      </FieldDescription>
    </Field>
  );
};

interface OnlyEmptyFieldProps {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  plural: string;
}

const OnlyEmptyField = ({ checked, disabled, onChange, plural }: OnlyEmptyFieldProps) => {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next)}
      />
      <FieldLabel htmlFor={id}>Only the {plural} where it is empty</FieldLabel>
    </Field>
  );
};

/**
 * The fill form, for both fill actions: the field (chosen here for selected records, the column's
 * own otherwise), the prompt (the field's saved one to start with), and for a column whether to
 * fill only its empty values. A changed prompt is saved on the field before the fill starts, when
 * the viewer may change fields, so the next fill reuses it.
 */
export const FillForm = ({
  action,
  object,
  onCancel,
  onSubmit,
  submitting,
  target,
}: ActionFormProps) => {
  const { orpc, slug } = useHost();
  const { attribute, attributes, choose } = useFillField(object, target);
  const mayEditFields = useMayCallOnceKnown(["attributes", "update"]);
  const saving = useMutation(orpc.attributes.update.mutationOptions());

  const forColumn = action.target === "attribute";
  const saved = attribute?.config.ai?.prompt ?? "";
  const busy = submitting || saving.isPending;
  const plural = (object?.labelPlural ?? "records").toLowerCase();

  // The prompt follows the chosen field's saved one until it is edited.
  const form = useAppForm({
    defaultValues: { onlyEmpty: true, prompt: saved },
    onSubmit: ({ value }) => {
      const prompt = value.prompt.trim();
      if (attribute === null || prompt === "" || busy) {
        return;
      }
      const start = () =>
        onSubmit(
          forColumn ? { onlyEmpty: value.onlyEmpty, prompt } : { attribute: attribute.id, prompt },
        );
      if (!mayEditFields || prompt === saved) {
        start();
        return;
      }
      saving.mutate(
        {
          attribute: attribute.id,
          config: { ai: { prompt } },
          object: attribute.objectId,
          workspace: slug,
        },
        { onSuccess: start },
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
      {forColumn ? null : (
        <FieldPicker attributes={attributes} chosen={attribute} disabled={busy} onChoose={choose} />
      )}
      <form.Field name="prompt">
        {(field) => (
          <PromptField
            disabled={busy}
            fieldLabel={attribute?.label ?? "it"}
            saves={mayEditFields}
            value={field.state.value}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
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
            <Button type="submit" disabled={attribute === null || !written || busy} loading={busy}>
              Fill with AI
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};
