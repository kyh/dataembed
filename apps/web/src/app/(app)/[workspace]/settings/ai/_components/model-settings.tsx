"use client";

import { useId, useState } from "react";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { CircleCheckIcon, CircleXIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { AiProvider, AiSettings } from "@repo/contract/ai/ai-schema";
import { AI_PROVIDER_LABELS, aiProviderSchema } from "@repo/contract/ai/ai-schema";
import { aiSettingsPageStatus } from "@repo/contract/ai/ai-setup-copy";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { orpc } from "@/orpc/client";
import { readsRefreshed } from "@/orpc/mutation-effects";

import { MODEL_SUGGESTIONS, modelFitsProvider } from "./model-options";

const PROVIDER_DESCRIPTIONS: Record<AiProvider, string> = {
  anthropic: "Your own Anthropic API key. Usage is billed to your Anthropic account.",
  gateway: "The deployment's Vercel AI Gateway: any vendor's model, no key of your own.",
  openai: "Your own OpenAI API key. Usage is billed to your OpenAI account.",
};

/** Ready, or why model calls can't run (worded for this page, and for who is reading it). */
const AiStatus = ({ mayChange, settings }: { mayChange: boolean; settings: AiSettings }) =>
  settings.ready ? (
    <p className="flex items-center gap-2 text-sm">
      <CircleCheckIcon className="size-4 text-emerald-500" aria-hidden="true" />
      Using <span className="font-mono text-xs">{settings.model}</span> via{" "}
      {AI_PROVIDER_LABELS[settings.provider]}.
    </p>
  ) : (
    <p className="flex items-start gap-2 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      {aiSettingsPageStatus(settings, mayChange)}
    </p>
  );

const ProviderPicker = ({
  gatewayAvailable,
  onChange,
  readOnly,
  value,
}: {
  gatewayAvailable: boolean;
  onChange: (provider: AiProvider) => void;
  readOnly: boolean;
  value: AiProvider;
}) => (
  <fieldset className="flex flex-col gap-2">
    <legend className="mb-2 text-sm font-medium">Provider</legend>
    <div className="grid gap-2 sm:grid-cols-3">
      {aiProviderSchema.options.map((provider) => (
        <label
          key={provider}
          className={cn(
            "flex flex-col gap-1 rounded-lg border p-3 text-sm transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
            readOnly ? "cursor-default" : "cursor-pointer",
            value === provider && "border-foreground/40 bg-accent",
            value !== provider && !readOnly && "hover:bg-accent/50",
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            <input
              type="radio"
              name="provider"
              value={provider}
              checked={value === provider}
              aria-label={AI_PROVIDER_LABELS[provider]}
              aria-describedby={`provider-${provider}-description`}
              onChange={() => onChange(provider)}
              className="accent-primary"
            />
            {AI_PROVIDER_LABELS[provider]}
          </span>
          <span id={`provider-${provider}-description`} className="text-xs text-muted-foreground">
            {PROVIDER_DESCRIPTIONS[provider]}
          </span>
          {provider === "gateway" && !gatewayAvailable ? (
            <span className="text-xs text-amber-600 dark:text-amber-400">
              Not available on this deployment.
            </span>
          ) : null}
        </label>
      ))}
    </div>
  </fieldset>
);

const TestResult = ({ result }: { result: { message: string; ok: boolean } }) => (
  <p
    className={cn(
      "flex items-start gap-1.5 text-sm",
      result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive",
    )}
  >
    {result.ok ? (
      <CircleCheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    ) : (
      <CircleXIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    )}
    {result.message}
  </p>
);

/** The last test's outcome, or what unsaved changes mean. */
const FormStatus = ({
  dirty,
  keyTyped,
  result,
}: {
  dirty: boolean;
  keyTyped: boolean;
  result: { message: string; ok: boolean } | null;
}) => {
  if (result) {
    return <TestResult result={result} />;
  }
  if (!dirty) {
    return null;
  }
  return (
    <p className="text-sm text-muted-foreground">
      {keyTyped
        ? "Saving tries the new key first, and stores it only if it works."
        : "Unsaved changes: test them first, or save to start using them."}
    </p>
  );
};

interface ModelFormProps {
  /** Members see the settings without the controls to change or test them. */
  readOnly: boolean;
  settings: AiSettings;
}

const ModelForm = ({ readOnly, settings }: ModelFormProps) => {
  const modelId = useId();
  const keyId = useId();
  const [provider, setProvider] = useState<AiProvider>(settings.provider);
  const [model, setModel] = useState(settings.model);
  const [apiKey, setApiKey] = useState("");

  // Its effects read the settings again, and the AI plugins whose readiness follows them. Saving
  // stays busy until the page has the settings, which the form compares its fields with.
  const saved = () => {
    setApiKey("");
    toast.success("AI settings saved");
  };
  const update = useMutation(
    orpc.ai.updateSettings.mutationOptions({
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null ? readsRefreshed(client, [orpc.ai.getSettings.key()]) : undefined,
      onSuccess: saved,
    }),
  );
  // A new key is tried with one model call first, and stored only when that works.
  const setKey = useMutation(
    orpc.ai.setApiKey.mutationOptions({
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null ? readsRefreshed(client, [orpc.ai.getSettings.key()]) : undefined,
      onSuccess: saved,
    }),
  );
  // Tests the provider and model the form shows with the stored key; saving stays its own step.
  // Its result, a failure included, shows under the form.
  const test = useMutation(orpc.ai.testSettings.mutationOptions({ meta: { errorToast: false } }));

  const ownKey = provider !== "gateway";
  const typedKey = ownKey ? apiKey.trim() : "";
  const storedKeyApplies = ownKey && settings.hasApiKey && provider === settings.provider;
  const dirty =
    provider !== settings.provider || model.trim() !== settings.model || typedKey !== "";
  const modelOk = modelFitsProvider(provider, model);
  const saving = update.isPending || setKey.isPending;

  const pickProvider = (next: AiProvider) => {
    setProvider(next);
    if (!modelFitsProvider(next, model)) {
      setModel(MODEL_SUGGESTIONS[next][0] ?? "");
    }
    test.reset();
  };
  const runTest = () => test.mutate({ model: model.trim(), provider });

  const save = () => {
    if (typedKey === "") {
      update.mutate({ model: model.trim(), provider });
    } else {
      setKey.mutate({ apiKey: typedKey, model: model.trim(), provider });
    }
  };

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!readOnly) {
          save();
        }
      }}
    >
      {/* A disabled fieldset disables every control inside it, suggestions and key included. */}
      <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
        <ProviderPicker
          value={provider}
          onChange={pickProvider}
          readOnly={readOnly}
          gatewayAvailable={settings.gatewayAvailable}
        />
        <FieldGroup>
          <Field data-invalid={!modelOk}>
            <FieldLabel htmlFor={modelId}>Model</FieldLabel>
            <Input
              id={modelId}
              value={model}
              spellCheck={false}
              autoComplete="off"
              className="w-full font-mono sm:w-96"
              aria-invalid={!modelOk}
              onChange={(event) => {
                setModel(event.target.value);
                test.reset();
              }}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {MODEL_SUGGESTIONS[provider].map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    setModel(suggestion);
                    test.reset();
                  }}
                  className={cn(
                    "rounded-md border px-2 py-0.5 font-mono text-xs transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50",
                    suggestion === model.trim() && "bg-accent",
                  )}
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <FieldDescription>
              {provider === "gateway"
                ? "AI Gateway ids are vendor/model, like anthropic/claude-sonnet-5."
                : `The ${AI_PROVIDER_LABELS[provider]} model id, without a vendor prefix.`}
            </FieldDescription>
          </Field>
          {ownKey ? (
            <Field>
              <div className="flex items-center gap-2">
                <FieldLabel htmlFor={keyId}>{AI_PROVIDER_LABELS[provider]} API key</FieldLabel>
                {storedKeyApplies ? (
                  <Badge variant="outline" className="text-emerald-600 dark:text-emerald-400">
                    <CircleCheckIcon data-icon="inline-start" />
                    Stored
                  </Badge>
                ) : (
                  <Badge variant="secondary">Not set</Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={keyId}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full sm:w-96"
                  placeholder={
                    storedKeyApplies ? "Enter a new key to replace it" : "Paste your key"
                  }
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    test.reset();
                  }}
                />
                {storedKeyApplies ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => setKey.mutate({ apiKey: null, model: model.trim(), provider })}
                  >
                    Remove key
                  </Button>
                ) : null}
              </div>
              <FieldDescription>
                Write-only: tried with one model call when you save, then stored encrypted, used for
                this workspace&apos;s model calls, never shown again.
              </FieldDescription>
            </Field>
          ) : null}
        </FieldGroup>
      </fieldset>
      {readOnly ? (
        <AdminOnlyNote className="border-t pt-4">
          Only workspace admins can change AI settings.
        </AdminOnlyNote>
      ) : (
        <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <FormStatus
              dirty={dirty}
              keyTyped={typedKey !== ""}
              result={test.error ? { message: test.error.message, ok: false } : (test.data ?? null)}
            />
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!modelOk || typedKey !== ""}
              loading={test.isPending}
              onClick={runTest}
            >
              Test connection
            </Button>
            <Button type="submit" size="sm" disabled={!dirty || !modelOk} loading={saving}>
              Save
            </Button>
          </div>
        </div>
      )}
    </form>
  );
};

/**
 * The workspace model: provider, model id, the workspace's own key, and a live test. Read-only
 * for members: only admins may change or test it.
 */
export const ModelSettings = ({ readOnly }: { readOnly: boolean }) => {
  const { settings } = useSuspenseQuery(orpc.ai.getSettings.queryOptions({ input: {} })).data;
  return (
    <div className="flex flex-col gap-5">
      <AiStatus mayChange={!readOnly} settings={settings} />
      <ModelForm
        key={`${settings.provider}:${settings.model}:${String(settings.hasApiKey)}`}
        readOnly={readOnly}
        settings={settings}
      />
    </div>
  );
};
