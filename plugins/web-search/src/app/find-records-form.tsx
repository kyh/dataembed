"use client";

import { useQuery } from "@tanstack/react-query";

import type { PluginDetail } from "@repo/contract/plugin/plugin-schema";
import type { ActionFormProps } from "@repo/plugin-sdk/app";
import { useHost } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { useAppForm } from "@repo/ui/lib/form";

import { findRecordsActionInput, MAX_LIMIT, MAX_QUERY_CHARS } from "../find-records/input";
import { manifest } from "../manifest";

// Empty: the plugin's Max results setting applies.
const limitOf = (text: string) => (text.trim() === "" ? undefined : Number(text));

/** Within the action's own bounds and the plugin's Max results, which caps it anyway. */
const limitFits = (text: string, max: number) => {
  const limit = limitOf(text);
  return (
    findRecordsActionInput.shape.limit.safeParse(limit).success &&
    (limit === undefined || limit <= max)
  );
};

/** What the form asks for, judged by the action's own input; null while it isn't one. */
const requestOf = ({ limit, query }: { limit: string; query: string }, max: number) => {
  const request = findRecordsActionInput.safeParse({ limit: limitOf(limit), query });
  return request.success && limitFits(limit, max) ? request.data : null;
};

// zod's own messages are written for API callers, not for a form.
const limitRule = (max: number) => `Enter a whole number from 1 to ${max}.`;

const maxResultsOf = ({ plugin }: { plugin: PluginDetail }) =>
  plugin.origin === "bundled"
    ? (manifest.settings.safeParse(plugin.settings.values).data?.maxResults ?? null)
    : null;

/** The plugin's Max results setting; null until it is read. */
const useMaxResults = () => {
  const { orpc, slug } = useHost();
  return (
    useQuery({
      ...orpc.plugins.get.queryOptions({ input: { pluginId: manifest.id, workspace: slug } }),
      select: maxResultsOf,
    }).data ?? null
  );
};

export const FindRecordsForm = ({ object, onCancel, onSubmit, submitting }: ActionFormProps) => {
  const plural = object?.labelPlural.toLowerCase() ?? "records";
  const singular = object?.labelSingular.toLowerCase() ?? "record";
  const maxResults = useMaxResults();
  const max = maxResults ?? MAX_LIMIT;

  const form = useAppForm({
    defaultValues: { limit: "", query: "" },
    onSubmit: ({ value }) => {
      const request = requestOf(value, max);
      if (request === null || submitting) {
        return;
      }
      const { limit, query } = request;
      onSubmit(limit === undefined ? { query } : { limit, query });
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
      <form.AppField name="query">
        {(field) => (
          <field.TextareaField
            label="What should we find?"
            description={`Describe the ${plural} in plain words. We search the web, read each page, and create a ${singular} for every page about one match, filling in the fields the page states. Websites already in ${plural} are skipped.`}
            textareaClassName="min-h-24 resize-y"
            maxLength={MAX_QUERY_CHARS}
            placeholder="Series A fintech startups in Berlin with a public API"
            disabled={submitting}
            submitOnModEnter
          />
        )}
      </form.AppField>
      <form.AppField
        name="limit"
        validators={{
          onChange: ({ value }) => (limitFits(value, max) ? undefined : limitRule(max)),
        }}
      >
        {(field) => (
          <field.TextField
            label="How many"
            description="The plugin's Max results setting caps it."
            className="[&_input]:w-32"
            inputMode="numeric"
            min={1}
            max={max}
            type="number"
            placeholder={maxResults === null ? undefined : `Up to ${maxResults}`}
            disabled={submitting}
          />
        )}
      </form.AppField>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <form.Subscribe selector={(state) => requestOf(state.values, max) !== null}>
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
