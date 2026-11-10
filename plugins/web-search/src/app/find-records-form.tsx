"use client";

import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { useAppForm } from "@repo/ui/lib/form";

import { findRecordsActionInput, MAX_LIMIT, MAX_QUERY_CHARS } from "../find-records/input";

// Empty: the plugin's Max results setting applies.
const limitOf = (text: string) => (text.trim() === "" ? undefined : Number(text));

/** What the form asks for, judged by the action's own input. */
const requestOf = ({ limit, query }: { limit: string; query: string }) =>
  findRecordsActionInput.safeParse({ limit: limitOf(limit), query });

// zod's own messages are written for API callers, not for a form.
const LIMIT_RULE = `Enter a whole number from 1 to ${MAX_LIMIT}.`;

export const FindRecordsForm = ({ object, onCancel, onSubmit, submitting }: ActionFormProps) => {
  const plural = object?.labelPlural.toLowerCase() ?? "records";
  const singular = object?.labelSingular.toLowerCase() ?? "record";

  const form = useAppForm({
    defaultValues: { limit: "", query: "" },
    onSubmit: ({ value }) => {
      const request = requestOf(value);
      if (!request.success || submitting) {
        return;
      }
      const { limit, query } = request.data;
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
      <form.AppField name="query">
        {(field) => (
          <field.TextareaField
            label="What should we find?"
            description={`Describe the ${plural} in plain words. We search the web, read each page, and create a ${singular} for every page about one match, filling in the fields the page states. Websites already in ${plural} are skipped.`}
            textareaClassName="min-h-24 resize-y"
            maxLength={MAX_QUERY_CHARS}
            placeholder="Series A fintech startups in Berlin with a public API"
            disabled={submitting}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                submit();
              }
            }}
          />
        )}
      </form.AppField>
      <form.AppField
        name="limit"
        validators={{
          onChange: ({ value }) =>
            findRecordsActionInput.shape.limit.safeParse(limitOf(value)).success
              ? undefined
              : LIMIT_RULE,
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
        <form.Subscribe selector={(state) => requestOf(state.values).success}>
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
