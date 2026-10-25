"use client";

import { useId, useState } from "react";
import { Button } from "@repo/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/components/sonner";
import { Switch } from "@repo/ui/components/switch";
import { Textarea } from "@repo/ui/components/textarea";
import { z } from "zod";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginInfo, PluginSettingInfo } from "@repo/contract/plugin/plugin-schema";

import { useUpdatePluginSettings } from "./plugin-mutations";

const textOf = (value: JsonValue | undefined) =>
  z.union([z.string(), z.number()]).safeParse(value).data?.toString() ?? "";

interface SettingInputProps {
  onChange: (value: JsonValue) => void;
  setting: PluginSettingInfo;
  value: JsonValue | undefined;
}

/** One manifest setting, rendered by its descriptor type. */
const SettingInput = ({ onChange, setting, value }: SettingInputProps) => {
  const id = useId();
  const description = setting.description ? (
    <FieldDescription>{setting.description}</FieldDescription>
  ) : null;

  if (setting.type === "boolean") {
    return (
      <Field orientation="horizontal">
        <Switch id={id} checked={value === true} onCheckedChange={(checked) => onChange(checked)} />
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={id}>{setting.label}</FieldLabel>
          {description}
        </div>
      </Field>
    );
  }
  if (setting.type === "select") {
    const options = setting.options ?? [];
    const selected = options.find((option) => option.value === textOf(value));
    return (
      <Field>
        <FieldLabel htmlFor={id}>{setting.label}</FieldLabel>
        <Select
          value={selected?.value ?? null}
          onValueChange={(next) => {
            if (next !== null) {
              onChange(next);
            }
          }}
        >
          <SelectTrigger id={id} className="w-full sm:w-72">
            <SelectValue placeholder="Choose…">{selected?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {description}
      </Field>
    );
  }
  if (setting.type === "text") {
    return (
      <Field>
        <FieldLabel htmlFor={id}>{setting.label}</FieldLabel>
        <Textarea
          id={id}
          rows={5}
          className="min-h-28"
          value={textOf(value)}
          onChange={(event) => onChange(event.target.value)}
        />
        {description}
      </Field>
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{setting.label}</FieldLabel>
      {/* Fields stretch their children; the wrapper lets the input keep its own width. */}
      <div>
        <Input
          id={id}
          type={setting.type === "number" ? "number" : "text"}
          inputMode={setting.type === "number" ? "decimal" : undefined}
          className={setting.type === "number" ? "w-40" : "w-full sm:w-96"}
          value={textOf(value)}
          onChange={(event) => {
            const text = event.target.value;
            if (setting.type === "number") {
              // Empty resets the setting to its default.
              onChange(text.trim() === "" ? null : Number(text));
            } else {
              onChange(text);
            }
          }}
        />
      </div>
      {description}
    </Field>
  );
};

const valuesOf = (settings: PluginSettingInfo[]): JsonObject =>
  Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));

/** The keys whose value differs from what's stored. */
const changedValues = (settings: PluginSettingInfo[], draft: JsonObject): JsonObject =>
  Object.fromEntries(
    settings.flatMap((setting) => {
      const next = draft[setting.key] ?? null;
      return JSON.stringify(next) === JSON.stringify(setting.value) ? [] : [[setting.key, next]];
    }),
  );

/** The plugin's non-secret settings, as its manifest declares them. Saves only what changed. */
export const PluginSettingsForm = ({ plugin }: { plugin: PluginInfo }) => {
  const update = useUpdatePluginSettings();
  const [draft, setDraft] = useState<JsonObject>(() => valuesOf(plugin.settings));
  const changes = changedValues(plugin.settings, draft);
  const dirty = Object.keys(changes).length > 0;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        update.mutate(
          { pluginId: plugin.id, settings: changes },
          {
            onSuccess: ({ plugin: saved }) => {
              setDraft(valuesOf(saved.settings));
              toast.success("Settings saved");
            },
          },
        );
      }}
    >
      <FieldGroup>
        {plugin.settings.map((setting) => (
          <SettingInput
            key={setting.key}
            setting={setting}
            value={draft[setting.key]}
            onChange={(value) => setDraft((previous) => ({ ...previous, [setting.key]: value }))}
          />
        ))}
      </FieldGroup>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {update.error ? (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {update.error.message}
          </p>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!dirty || update.isPending}
          onClick={() => setDraft(valuesOf(plugin.settings))}
        >
          Discard
        </Button>
        <Button type="submit" size="sm" disabled={!dirty} loading={update.isPending}>
          Save settings
        </Button>
      </div>
    </form>
  );
};
