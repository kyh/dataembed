"use client";

import { useId } from "react";

import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Field, FieldDescription, FieldLabel } from "@repo/ui/components/field";
import { Textarea } from "@repo/ui/components/textarea";
import { useAppForm } from "@repo/ui/lib/form";

import { MAX_LIMIT, MAX_QUERY_CHARS, MIN_QUERY_CHARS } from "../find-records/input";

/** Empty → use the workspace default; otherwise a whole number in range, or null if invalid. */
const parseLimit = (text: string): number | null | undefined => {
  if (text.trim() === "") {
    return undefined;
  }
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT ? value : null;
};

const LIMIT_RULE = `Enter a whole number from 1 to ${MAX_LIMIT}.`;

/**
 * The Find records form: what to look for, in plain words, and optionally how many. Submits
 * `{ query, limit? }`; an empty limit lets the server apply the Max results setting.
 */
export const FindRecordsForm = ({ object, onCancel, onSubmit, submitting }: ActionFormProps) => {
  const queryId = useId();
  const plural = object?.labelPlural.toLowerCase() ?? "records";
  const singular = object?.labelSingular.toLowerCase() ?? "record";

  const form = useAppForm({
    defaultValues: { limit: "", query: "" },
    onSubmit: ({ value }) => {
      const query = value.query.trim();
      const limit = parseLimit(value.limit);
      if (query.length < MIN_QUERY_CHARS || limit === null || submitting) {
        return;
      }
      onSubmit(limit === undefined ? { query } : { limit, query });
    },
  });
  const submit = () => {
    void form.handleSubmit();
  };

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <form.Field name="query">
        {(field) => (
          <Field>
            <FieldLabel htmlFor={queryId}>What should we find?</FieldLabel>
            <Textarea
              id={queryId}
              className="min-h-24 resize-y"
              name={field.name}
              value={field.state.value}
              maxLength={MAX_QUERY_CHARS}
              placeholder="Series A fintech startups in Berlin with a public API"
              disabled={submitting}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  submit();
                }
              }}
              aria-describedby={`${queryId}-help`}
            />
            <FieldDescription id={`${queryId}-help`}>
              Describe the {plural} in plain words. We search the web, read each page, and create a{" "}
              {singular} for every page about one match, filling in the fields the page states.
              Websites already in {plural} are skipped.
            </FieldDescription>
          </Field>
        )}
      </form.Field>
      <form.AppField
        name="limit"
        validators={{
          onChange: ({ value }) => (parseLimit(value) === null ? LIMIT_RULE : undefined),
        }}
      >
        {(field) => (
          <field.TextField
            label="How many"
            description="Leave empty for the plugin's Max results setting, which also caps this number."
            className="[&_input]:w-32"
            inputMode="numeric"
            min={1}
            max={MAX_LIMIT}
            type="number"
            placeholder="Default"
            disabled={submitting}
          />
        )}
      </form.AppField>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <form.Subscribe
          selector={(state) =>
            state.values.query.trim().length >= MIN_QUERY_CHARS &&
            parseLimit(state.values.limit) !== null
          }
        >
          {(ready) => (
            <Button type="submit" disabled={!ready || submitting} loading={submitting}>
              Find {plural}
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};
