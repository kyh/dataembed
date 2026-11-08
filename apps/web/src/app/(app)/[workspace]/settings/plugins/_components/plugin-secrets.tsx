"use client";

import { CircleCheckIcon, ServerIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { z } from "zod";

import type { BundledPluginInfo, PluginSecretInfo } from "@repo/contract/plugin/plugin-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

import { useSetPluginSecrets } from "./plugin-mutations";

/** Where the value the plugin uses comes from: the workspace, the deployment, or nowhere. */
const SecretBadge = ({ secret }: { secret: PluginSecretInfo }) => {
  if (secret.isSet) {
    return (
      <Badge variant="outline" className="text-emerald-600 dark:text-emerald-400">
        <CircleCheckIcon data-icon="inline-start" />
        Set
      </Badge>
    );
  }
  if (secret.envFallback) {
    return (
      <Badge variant="outline">
        <ServerIcon data-icon="inline-start" />
        From environment
      </Badge>
    );
  }
  return <Badge variant="secondary">Not set</Badge>;
};

const secretValueInput = z.object({ value: z.string().trim().min(1, "Paste the key first") });

/** Changes one secret: replace or remove it. Admins only. */
const SecretForm = ({
  plugin,
  secret,
}: {
  plugin: BundledPluginInfo;
  secret: PluginSecretInfo;
}) => {
  const workspace = useWorkspaceSlug();
  const update = useSetPluginSecrets();

  const change = (next: string | null) => ({
    pluginId: plugin.id,
    secrets: { [secret.key]: next },
    workspace,
  });

  const form = useAppForm({
    defaultValues: { value: "" },
    onSubmit: async ({ formApi, value }) => {
      try {
        await update.mutateAsync(change(value.value.trim()));
        formApi.reset();
        toast.success(`${secret.label} saved`);
      } catch {
        // Refused: the mutation's toast says why, and the key stays to try again.
      }
    },
    validators: { onSubmit: secretValueInput },
  });

  const confirmClear = () => {
    alertDialog.open(`Remove the ${secret.label}?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          await update.mutateAsync(change(null), {
            onSuccess: () => toast.success(`${secret.label} removed`),
          });
        },
        variant: "destructive",
      },
      description: secret.envFallback
        ? "The plugin falls back to the key this deployment provides."
        : "Features that need it stop working until you add a key again.",
    });
  };

  return (
    <form
      className="flex flex-wrap items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="value">
        {(field) => (
          <field.TextField
            label={secret.label}
            labelClassName="sr-only"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={secret.isSet ? "Enter a new value to replace it" : "Paste the key"}
            className="w-full sm:w-96"
          />
        )}
      </form.AppField>
      <form.AppForm>
        <form.SubmitButton size="sm">{secret.isSet ? "Replace" : "Save"}</form.SubmitButton>
      </form.AppForm>
      {secret.isSet ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={update.isPending}
          onClick={confirmClear}
        >
          Remove
        </Button>
      ) : null}
    </form>
  );
};

/** One secret: whether it's set (and where from), and for admins the form to change it. */
const SecretRow = ({
  plugin,
  readOnly,
  secret,
}: {
  plugin: BundledPluginInfo;
  readOnly: boolean;
  secret: PluginSecretInfo;
}) => (
  <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">{secret.label}</span>
      <SecretBadge secret={secret} />
    </div>
    {secret.description ? (
      <p className="text-sm text-muted-foreground">{secret.description}</p>
    ) : null}
    {readOnly ? null : <SecretForm plugin={plugin} secret={secret} />}
  </li>
);

/**
 * The plugin's secrets: write-only. The page only ever learns whether one is set (by the
 * workspace, or by the deployment's environment), never the value. Members only see that.
 */
export const PluginSecrets = ({
  plugin,
  readOnly,
}: {
  plugin: BundledPluginInfo;
  readOnly: boolean;
}) => (
  <ul className="flex flex-col divide-y">
    {plugin.secrets.map((secret) => (
      <SecretRow key={secret.key} plugin={plugin} readOnly={readOnly} secret={secret} />
    ))}
  </ul>
);
