"use client";

import type { ActionTarget, PluginActionSummary } from "@repo/contract/action/action-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { toast } from "@repo/ui/components/sonner";
import { busyClose } from "@repo/ui/lib/busy-close";
import { useMutation } from "@tanstack/react-query";
import { createElement, useCallback, useState } from "react";
import type { ReactNode } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { JsonSchemaForm } from "@/components/forms/json-schema-form";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugin-host/registry";

interface ActionRequest {
  action: PluginActionSummary;
  target: ActionTarget;
}

export interface ActionRunner {
  dialog: ReactNode;
  /** Stable; ignored while a run is open. */
  run: (action: PluginActionSummary, target: ActionTarget) => void;
}

/**
 * Runs plugin actions from anywhere in a page: every run opens a dialog with the plugin's own form,
 * or one generated from the action's JSON Schema (for an action without input, a confirm). While it
 * runs the dialog stays put; a failure leaves it open with its input, and it closes once what the
 * run changed is read again. Render `dialog`.
 */
export const useActionRunner = (object: CrmObject | null) => {
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const workspace = useWorkspaceSlug();

  const { isPending, mutate } = useMutation(
    orpc.actions.run.mutationOptions({
      onSuccess: (result) => {
        toast.success(result.message ?? "Done");
      },
    }),
  );

  const run = useCallback((action: PluginActionSummary, target: ActionTarget) => {
    setRequest((current) => current ?? { action, target });
  }, []);

  const close = busyClose({
    busy: isPending,
    onClose: () => {
      setRequest(null);
    },
  });

  const submit = (input: JsonObject) => {
    if (!request || isPending) {
      return;
    }

    mutate(
      {
        actionId: request.action.id,
        input,
        pluginId: request.action.pluginId,
        target: request.target,
        workspace,
      },
      {
        onSuccess: () => {
          setRequest(null);
        },
      },
    );
  };

  const CustomForm = request
    ? appRegistry.actionForm(request.action.pluginId, request.action.id)
    : null;

  let form: ReactNode = null;

  if (request && CustomForm) {
    form = createElement(CustomForm, {
      action: request.action,
      object,
      onCancel: close.cancel,
      onSubmit: submit,
      submitting: isPending,
      target: request.target,
    });
  } else if (request) {
    form = (
      <JsonSchemaForm
        schema={request.action.input}
        submitLabel={request.action.title}
        submitting={isPending}
        onCancel={() => {
          close.cancel();
        }}
        onSubmit={submit}
      />
    );
  }

  const dialog = (
    <Dialog open={request !== null} {...close.root}>
      <DialogContent className="sm:max-w-lg" {...close.content}>
        <DialogHeader>
          <DialogTitle>{request?.action.title}</DialogTitle>
          <DialogDescription>{request?.action.description}</DialogDescription>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );

  return { dialog, run };
};
