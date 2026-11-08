"use client";

import { createElement, useCallback, useState } from "react";
import type { ReactNode } from "react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ActionTarget, PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { JsonSchemaForm } from "@/components/forms/json-schema-form";
import { appRegistry } from "@/plugins/registry";

import { useRunAction } from "./use-plugins";

interface PendingAction {
  action: PluginActionInfo;
  target: ActionTarget;
}

/** True when an action takes no input the person needs to give. */
const needsNoInput = (action: PluginActionInfo) =>
  appRegistry.actionForm(action.pluginId, action.id) === null &&
  parseObjectSchema(action.input).fields.length === 0;

/**
 * Runs plugin actions from anywhere in a page. `run(action, target)` submits right away when the
 * action needs no input (asking first when it is destructive); otherwise it opens a dialog with
 * the plugin's own form, or a form generated from the action's JSON Schema. Render `dialog`.
 */
export const useActionRunner = (object: CrmObject | null) => {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const workspace = useWorkspaceSlug();
  // `mutate` is stable across renders, so `run` (and everything keyed on it) is too.
  const { isPending, mutate } = useRunAction();

  const submit = useCallback(
    (request: PendingAction, input: JsonObject) => {
      mutate(
        {
          actionId: request.action.id,
          input,
          pluginId: request.action.pluginId,
          target: request.target,
          workspace,
        },
        { onSuccess: () => setPending(null) },
      );
    },
    [mutate, workspace],
  );

  const run = useCallback(
    (action: PluginActionInfo, target: ActionTarget) => {
      const request = { action, target };
      if (!needsNoInput(action)) {
        setPending(request);
        return;
      }
      if (action.destructive) {
        alertDialog.open(`${action.title}?`, {
          action: {
            label: action.title,
            onClick: () => submit(request, {}),
            variant: "destructive",
          },
          description: action.description,
        });
        return;
      }
      submit(request, {});
    },
    [submit],
  );

  const close = () => setPending(null);
  const CustomForm = pending
    ? appRegistry.actionForm(pending.action.pluginId, pending.action.id)
    : null;

  let form: ReactNode = null;
  if (pending && CustomForm) {
    form = createElement(CustomForm, {
      action: pending.action,
      object,
      onCancel: close,
      onSubmit: (input: JsonObject) => submit(pending, input),
      submitting: isPending,
      target: pending.target,
    });
  } else if (pending) {
    form = (
      <JsonSchemaForm
        schema={pending.action.input}
        submitLabel={pending.action.title}
        submitting={isPending}
        onCancel={close}
        onSubmit={(input) => submit(pending, input)}
      />
    );
  }

  const dialog = (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && !isPending) {
          close();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{pending?.action.title}</DialogTitle>
          <DialogDescription>{pending?.action.description}</DialogDescription>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );

  return { dialog, run };
};
