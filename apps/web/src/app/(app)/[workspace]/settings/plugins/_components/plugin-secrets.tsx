"use client";

import { useState } from "react";
import { CircleCheckIcon, ServerIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";

import type { PluginInfo, PluginSecretInfo } from "@repo/contract/plugin/plugin-schema";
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

/** Changes one secret: replace or remove it. Admins only. */
const SecretForm = ({ plugin, secret }: { plugin: PluginInfo; secret: PluginSecretInfo }) => {
  const workspace = useWorkspaceSlug();
  const update = useSetPluginSecrets();
  const [value, setValue] = useState("");

  const change = (next: string | null) => ({
    pluginId: plugin.id,
    secrets: { [secret.key]: next },
    workspace,
  });
  const saved = (done: string) => () => {
    setValue("");
    toast.success(done);
  };

  const confirmClear = () => {
    alertDialog.open(`Remove the ${secret.label}?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          await update.mutateAsync(change(null), { onSuccess: saved(`${secret.label} removed`) });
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
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim().length > 0) {
          update.mutate(change(value.trim()), { onSuccess: saved(`${secret.label} saved`) });
        }
      }}
    >
      <Input
        type="password"
        aria-label={secret.label}
        autoComplete="off"
        spellCheck={false}
        placeholder={secret.isSet ? "Enter a new value to replace it" : "Paste the key"}
        className="w-full sm:w-96"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        disabled={value.trim().length === 0}
        loading={update.isPending}
      >
        {secret.isSet ? "Replace" : "Save"}
      </Button>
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
  plugin: PluginInfo;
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
export const PluginSecrets = ({ plugin, readOnly }: { plugin: PluginInfo; readOnly: boolean }) => (
  <ul className="flex flex-col divide-y">
    {plugin.secrets.map((secret) => (
      <SecretRow key={secret.key} plugin={plugin} readOnly={readOnly} secret={secret} />
    ))}
  </ul>
);
