"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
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
import { isIntegerSetting, settingError } from "./setting-validation";

const textOf = (value: JsonValue | undefined) =>
  z.union([z.string(), z.number()]).safeParse(value).data?.toString() ?? "";

interface SettingInputProps {
  /** Why the current value can't be saved; null when it can. */
  error: string | null;
  onChange: (value: JsonValue) => void;
  setting: PluginSettingInfo;
  value: JsonValue | undefined;
}

/**
 * A number setting with its manifest bounds on the input (`step` 1 when only whole numbers are
 * allowed) and the reason it can't be saved shown inline.
 */
const NumberSettingInput = ({
  description,
  error,
  id,
  onChange,
  setting,
  value,
}: SettingInputProps & { description: ReactNode; id: string }) => {
  const integer = isIntegerSetting(setting);
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={id}>{setting.label}</FieldLabel>
      {/* Fields stretch their children; the wrapper lets the input keep its own width. */}
      <div>
        <Input
          id={id}
          type="number"
          inputMode={integer ? "numeric" : "decimal"}
          min={setting.min ?? undefined}
          max={setting.max ?? undefined}
          step={integer ? 1 : "any"}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : `${id}-error`}
          className="w-40"
          value={textOf(value)}
          onChange={(event) => {
            const text = event.target.value;
            // Empty resets the setting to its default.
            onChange(text.trim() === "" ? null : Number(text));
          }}
        />
      </div>
      {description}
      {error === null ? null : <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
};

/** One manifest setting, rendered by its descriptor type. */
const SettingInput = ({ error, onChange, setting, value }: SettingInputProps) => {
  const id = useId();
  const description = setting.description ? (
    <FieldDescription>{setting.description}</FieldDescription>
  ) : null;
  const placeholder = setting.placeholder ?? undefined;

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
          maxLength={setting.maxLength ?? undefined}
          placeholder={placeholder}
          value={textOf(value)}
          onChange={(event) => onChange(event.target.value)}
        />
        {description}
      </Field>
    );
  }
  if (setting.type === "number") {
    return (
      <NumberSettingInput
        description={description}
        error={error}
        id={id}
        onChange={onChange}
        setting={setting}
        value={value}
      />
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{setting.label}</FieldLabel>
      {/* Fields stretch their children; the wrapper lets the input keep its own width. */}
      <div>
        <Input
          id={id}
          className="w-full sm:w-96"
          maxLength={setting.maxLength ?? undefined}
          placeholder={placeholder}
          value={textOf(value)}
          onChange={(event) => onChange(event.target.value)}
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

/**
 * The plugin's non-secret settings, as its manifest declares them. Saves only what changed.
 * Read-only for members: only admins may change them.
 */
export const PluginSettingsForm = ({
  plugin,
  readOnly,
}: {
  plugin: PluginInfo;
  readOnly: boolean;
}) => {
  const update = useUpdatePluginSettings();
  const [draft, setDraft] = useState<JsonObject>(() => valuesOf(plugin.settings));
  const changes = changedValues(plugin.settings, draft);
  const dirty = Object.keys(changes).length > 0;
  const errors = new Map(
    plugin.settings.map((setting) => [setting.key, settingError(setting, draft[setting.key])]),
  );
  const invalid = [...errors.values()].some((error) => error !== null);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (invalid || readOnly) {
          return;
        }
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
      {/* A disabled fieldset disables every input inside it. */}
      <fieldset disabled={readOnly} className="min-w-0">
        <FieldGroup>
          {plugin.settings.map((setting) => (
            <SettingInput
              key={setting.key}
              error={errors.get(setting.key) ?? null}
              setting={setting}
              value={draft[setting.key]}
              onChange={(value) => setDraft((previous) => ({ ...previous, [setting.key]: value }))}
            />
          ))}
        </FieldGroup>
      </fieldset>
      {readOnly ? null : (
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
          <Button type="submit" size="sm" disabled={!dirty || invalid} loading={update.isPending}>
            Save settings
          </Button>
        </div>
      )}
    </form>
  );
};
