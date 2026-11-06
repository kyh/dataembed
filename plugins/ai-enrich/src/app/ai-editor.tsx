"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { PencilIcon } from "lucide-react";

import { valueText } from "@repo/contract/crm/value-text";
import type { FieldEditorProps } from "@repo/plugin-sdk/contributions/field-type-app";
import { Button } from "@repo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Textarea } from "@repo/ui/components/textarea";

import type { AiConfig } from "../config";
import { readConfigDraft, VERDICTS } from "../config";
import { AiCell, VERDICT_STYLES } from "./ai-cell";
import { editedValue } from "./edit-value";

/** The choices a picked output type offers, by stored value. */
const choicesOf = (config: AiConfig): { label: string; value: string }[] | null => {
  switch (config.outputType) {
    case "select": {
      return config.options.map((option) => ({ label: option, value: option }));
    }
    case "verdict": {
      return VERDICTS.map((verdict) => ({ label: VERDICT_STYLES[verdict].label, value: verdict }));
    }
    case "checkbox": {
      return [
        { label: "Yes", value: "true" },
        { label: "No", value: "false" },
      ];
    }
    default: {
      return null;
    }
  }
};

/** The draft's input: a list to pick from, a text area for text, else one typed line. */
const DraftInput = ({
  config,
  draft,
  id,
  onChange,
}: {
  config: AiConfig;
  draft: string;
  id: string;
  onChange: (draft: string) => void;
}) => {
  const choices = choicesOf(config);
  if (choices) {
    return (
      <Select value={draft === "" ? null : draft} onValueChange={(next) => onChange(next ?? "")}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Empty">
            {choices.find((choice) => choice.value === draft)?.label ?? draft}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (config.outputType === "text") {
    return (
      <Textarea
        id={id}
        className="min-h-20"
        value={draft}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    <Input
      id={id}
      type={config.outputType === "date" ? "date" : "text"}
      inputMode={config.outputType === "number" ? "decimal" : undefined}
      value={draft}
      onChange={(event) => onChange(event.target.value)}
    />
  );
};

/**
 * Sets an AI field's value by hand. The value is saved like any field's: the person who set it
 * is its provenance, and running the field again replaces it.
 */
const EditValue = ({ attribute, onCommit, value }: FieldEditorProps) => {
  const id = useId();
  const config = readConfigDraft(attribute.config.plugin ?? {});
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const onOpenChange = (next: boolean) => {
    if (next) {
      setDraft(valueText(value));
      setError(null);
    }
    setOpen(next);
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const edited = editedValue(config.outputType, draft);
    if ("error" in edited) {
      setError(edited.error);
      return;
    }
    setOpen(false);
    onCommit(edited.value);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        aria-label="Edit value"
        title="Edit value"
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <PencilIcon className="size-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <form className="flex flex-col gap-3" onSubmit={save}>
          <Field data-invalid={error !== null}>
            <FieldLabel htmlFor={id}>{attribute.label}</FieldLabel>
            <DraftInput
              config={config}
              draft={draft}
              id={id}
              onChange={(next) => {
                setDraft(next);
                setError(null);
              }}
            />
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>
          <p className="text-xs text-muted-foreground">
            Your value is kept until the field runs again.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Save
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
};

/** A record page's AI field: its cell (run, status, value and evidence), and "Edit value". */
export const AiEditor = (props: FieldEditorProps) => (
  <div className="flex min-h-8 items-center gap-1 px-2 text-sm">
    <span className="flex min-w-0 flex-1 items-center">
      <AiCell {...props} editing={null} />
    </span>
    <EditValue {...props} />
  </div>
);
