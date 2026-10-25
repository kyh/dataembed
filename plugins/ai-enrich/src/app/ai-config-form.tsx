"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { PlusIcon, XIcon } from "lucide-react";

import type { FieldConfigFormProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";

import type { AiConfig, OutputType } from "../config";
import {
  CONFIG_MESSAGES,
  OUTPUT_TYPES,
  PROMPT_MAX_CHARS,
  outputTypeSchema,
  readConfigDraft,
} from "../config";
import { findWebsiteAttribute } from "../website";
import { promptReferences } from "../template";
import { CHIP_CLASS, SELECT_CLASS, TEXTAREA_CLASS, cx } from "./styles";

const MAX_OPTIONS = 50;

const OUTPUT_TYPE_INFO: Record<OutputType, { description: string; label: string }> = {
  checkbox: { description: "Yes or no.", label: "Yes / no" },
  date: { description: "A calendar date.", label: "Date" },
  number: { description: "A number, without units.", label: "Number" },
  select: { description: "One of the options you list below.", label: "Select" },
  text: { description: "A short free-text answer.", label: "Text" },
  url: { description: "A link.", label: "URL" },
  verdict: {
    description:
      "Judges each record against the prompt as a criterion: match, partial, no match or unknown, with the quote that decided it.",
    label: "Verdict",
  },
};

/** The option list editor for `select` outputs: chips with remove buttons and an add input. */
const OptionsEditor = ({
  onChange,
  options,
}: {
  onChange: (options: string[]) => void;
  options: string[];
}) => {
  const inputId = useId();
  const [draft, setDraft] = useState("");
  const option = draft.trim();
  const canAdd = option.length > 0 && !options.includes(option) && options.length < MAX_OPTIONS;

  const add = () => {
    if (canAdd) {
      onChange([...options, option]);
      setDraft("");
    }
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      add();
    }
  };

  return (
    <Field>
      <FieldLabel htmlFor={inputId}>Options</FieldLabel>
      {options.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Options">
          {options.map((item) => (
            <li key={item} className={cx(CHIP_CLASS, "bg-muted pr-1 text-foreground")}>
              <span className="truncate">{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                className="inline-flex size-4 items-center justify-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => onChange(options.filter((candidate) => candidate !== item))}
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Input
          id={inputId}
          value={draft}
          maxLength={200}
          placeholder="Add an option"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <Button type="button" variant="outline" onClick={add} disabled={!canAdd}>
          <PlusIcon aria-hidden />
          Add
        </Button>
      </div>
      {options.length === 0 ? <FieldError>{CONFIG_MESSAGES.noOptions}</FieldError> : null}
    </Field>
  );
};

/**
 * Editor for an AI attribute's `config.plugin`: the prompt (with chips that insert `{{slug}}`
 * references to the object's other fields), the output type, options for selects, web
 * grounding and auto-run. Controlled: every change calls `onChange` with the whole config.
 */
export const AiConfigForm = ({ attributes, object, onChange, value }: FieldConfigFormProps) => {
  const promptId = useId();
  const outputId = useId();
  const groundingId = useId();
  const autoRunId = useId();
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const config = readConfigDraft(value);
  const update = (patch: Partial<AiConfig>) => onChange({ ...config, ...patch });

  const referenceable = attributes.filter((attribute) => !attribute.isHidden);
  const known = new Set(attributes.map((attribute) => attribute.slug));
  const referenced = new Set(promptReferences(config.prompt));
  const unknown = [...referenced].filter((slug) => !known.has(slug));
  const website = findWebsiteAttribute(attributes);

  const insertReference = (slug: string) => {
    const textarea = promptRef.current;
    const token = `{{${slug}}}`;
    const start = textarea?.selectionStart ?? config.prompt.length;
    const end = textarea?.selectionEnd ?? start;
    update({ prompt: `${config.prompt.slice(0, start)}${token}${config.prompt.slice(end)}` });
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <Field>
        <FieldLabel htmlFor={promptId}>Prompt</FieldLabel>
        <textarea
          ref={promptRef}
          id={promptId}
          className={TEXTAREA_CLASS}
          value={config.prompt}
          maxLength={PROMPT_MAX_CHARS}
          placeholder="What is {{name}}'s main product, in one sentence?"
          aria-invalid={config.prompt.trim().length === 0 || unknown.length > 0}
          aria-describedby={`${promptId}-help`}
          onChange={(event) => update({ prompt: event.target.value })}
        />
        <div className="flex items-start justify-between gap-3">
          <FieldDescription id={`${promptId}-help`}>
            Runs once per {object.labelSingular.toLowerCase()}. Insert a field to use its value.
          </FieldDescription>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {config.prompt.length}/{PROMPT_MAX_CHARS}
          </span>
        </div>
        {referenceable.length > 0 ? (
          <fieldset className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">Insert a field</legend>
            {referenceable.map((attribute) => (
              <button
                key={attribute.id}
                type="button"
                className={cx(
                  CHIP_CLASS,
                  "border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
                  referenced.has(attribute.slug)
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground",
                )}
                title={`Insert {{${attribute.slug}}}`}
                onClick={() => insertReference(attribute.slug)}
              >
                {attribute.label}
              </button>
            ))}
          </fieldset>
        ) : null}
        {unknown.length > 0 ? (
          <FieldError>
            {object.labelPlural} has no field {unknown.map((slug) => `{{${slug}}}`).join(", ")}.
          </FieldError>
        ) : null}
      </Field>

      <Field>
        <FieldLabel htmlFor={outputId}>Output</FieldLabel>
        <select
          id={outputId}
          className={SELECT_CLASS}
          value={config.outputType}
          aria-describedby={`${outputId}-help`}
          onChange={(event) => {
            const outputType = outputTypeSchema.safeParse(event.target.value);
            if (outputType.success) {
              update({ outputType: outputType.data });
            }
          }}
        >
          {OUTPUT_TYPES.map((type) => (
            <option key={type} value={type}>
              {OUTPUT_TYPE_INFO[type].label}
            </option>
          ))}
        </select>
        <FieldDescription id={`${outputId}-help`}>
          {OUTPUT_TYPE_INFO[config.outputType].description}
        </FieldDescription>
      </Field>

      {config.outputType === "select" ? (
        <OptionsEditor options={config.options} onChange={(options) => update({ options })} />
      ) : null}

      <Field orientation="horizontal">
        <input
          id={groundingId}
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={config.grounding === "web"}
          disabled={!website && config.grounding !== "web"}
          onChange={(event) => update({ grounding: event.target.checked ? "web" : "none" })}
        />
        <FieldContent>
          <FieldLabel htmlFor={groundingId}>Read the website</FieldLabel>
          <FieldDescription>
            {website
              ? `Reads the page in ${website.label} and cites it as the source.`
              : `Add a URL or website field to ${object.labelPlural} to use this.`}
          </FieldDescription>
        </FieldContent>
      </Field>

      <Field orientation="horizontal">
        <input
          id={autoRunId}
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={config.autoRun}
          onChange={(event) => update({ autoRun: event.target.checked })}
        />
        <FieldContent>
          <FieldLabel htmlFor={autoRunId}>Fill new records automatically</FieldLabel>
          <FieldDescription>
            Computes the value as soon as a {object.labelSingular.toLowerCase()} is created.
          </FieldDescription>
        </FieldContent>
      </Field>
    </div>
  );
};
