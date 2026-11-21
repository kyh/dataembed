"use client";

import { useMemo } from "react";
import { revalidateLogic, useStore } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldGroup } from "@repo/ui/components/field";
import { busyClose } from "@repo/ui/lib/busy-close";
import { useAppForm } from "@repo/ui/lib/form";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { View } from "@repo/contract/view/view-schema";
import { createViewInput } from "@repo/contract/view/view-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { contractRule } from "@/components/forms/contract-rule";
import { SchemaFieldInput } from "@/components/forms/json-schema-form";
import {
  fieldProblems,
  fieldsOfZodSchema,
  initialValuesOf,
  submittableValues,
} from "@/components/forms/json-schema";
import { orpc } from "@/orpc/client";
import type { ClientViewType } from "@/plugins/registry";

import type { ViewSaveOutcome } from "./use-view-layer";

export type NewViewTarget =
  | { kind: "create"; viewType: ClientViewType }
  | { kind: "change"; view: View; viewType: ClientViewType };

const viewName = contractRule(createViewInput.shape.name, "Enter a name.");

interface NewViewDialogProps {
  attributes: readonly Attribute[];
  flush: () => Promise<ViewSaveOutcome>;
  object: CrmObject;
  /** A view changed its type: what the change logged, to undo it. */
  onChanged: (changed: { activityIds: string[] }) => void;
  onClose: () => void;
  onDone: (viewId: string) => void;
  target: NewViewTarget;
}

/**
 * Also for a view switching to a type it has no options stored for ("Change to → Board"). Render it
 * only while open, keyed on its target: each type starts from its own defaults.
 */
export const NewViewDialog = ({
  attributes,
  flush,
  object,
  onChanged,
  onClose,
  onDone,
  target,
}: NewViewDialogProps) => {
  const { viewType } = target;
  const workspace = useWorkspaceSlug();

  const fields = useMemo(
    () => fieldsOfZodSchema(viewType.declaration.options).fields.filter((field) => field.required),
    [viewType],
  );

  const create = useMutation(orpc.views.create.mutationOptions());
  const change = useMutation(orpc.views.update.mutationOptions());

  const save = async (name: string, options: JsonObject) => {
    if (target.kind === "change") {
      if ((await flush()) === "failed") {
        return null;
      }

      const changed = await change.mutateAsync({
        object: object.id,
        options,
        type: viewType.type,
        view: target.view.id,
        workspace,
      });

      onChanged(changed);

      return changed;
    }

    return create.mutateAsync({
      name: name.trim(),
      object: object.id,
      options,
      type: viewType.type,
      workspace,
    });
  };

  const form = useAppForm({
    defaultValues: { name: viewType.declaration.title, options: initialValuesOf(fields) },
    onSubmit: async ({ value }) => {
      const saved = await save(value.name, submittableValues(fields, value.options)).catch(
        () => null,
      );

      if (saved) {
        onDone(saved.view.id);
        onClose();
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }) => {
        const problems = Object.entries(
          fieldProblems(viewType.declaration.options, fields, value.options),
        );

        return problems.length > 0
          ? {
              fields: Object.fromEntries(
                problems.map(([key, problem]) => [`options.${key}`, problem]),
              ),
            }
          : undefined;
      },
    },
  });

  const attempted = useStore(form.store, (state) => state.submissionAttempts > 0);
  const busy = useStore(form.store, (state) => state.isSubmitting);
  const close = busyClose({ busy, onClose });

  const { title } = viewType.declaration;

  return (
    <Dialog open {...close.root}>
      <DialogContent {...close.content}>
        <form
          className="grid gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
          noValidate
        >
          <DialogHeader>
            <DialogTitle>
              {target.kind === "create"
                ? `New ${title.toLowerCase()}`
                : `Change to ${title.toLowerCase()}`}
            </DialogTitle>
            <DialogDescription>{viewType.declaration.description}</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            {target.kind === "create" ? (
              <form.AppField name="name" validators={{ onChange: viewName }}>
                {(field) => (
                  <field.TextField label="Name" autoFocus maxLength={80} disabled={busy} />
                )}
              </form.AppField>
            ) : null}
            {fields.map((field) => (
              <form.AppField key={field.key} name={`options.${field.key}`}>
                {() => <SchemaFieldInput attributes={attributes} disabled={busy} field={field} />}
              </form.AppField>
            ))}
          </FieldGroup>
          <DialogFooter>
            <DialogClose
              disabled={close.closeDisabled}
              render={<Button type="button" variant="ghost" />}
            >
              Cancel
            </DialogClose>
            <form.Subscribe selector={(state) => state.canSubmit}>
              {(canSubmit) => (
                <Button type="submit" loading={busy} disabled={attempted && !canSubmit}>
                  {target.kind === "create" ? `Create ${title.toLowerCase()}` : "Change"}
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
