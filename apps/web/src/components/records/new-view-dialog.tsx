"use client";

import { useMemo } from "react";
import { revalidateLogic, useStore } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { View } from "@repo/contract/crm/view-schema";
import { createViewInput } from "@repo/contract/crm/view-schema";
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
  onDone: (viewId: string) => void;
  onOpenChange: (open: boolean) => void;
  target: NewViewTarget | null;
}

const DialogBody = ({
  attributes,
  flush,
  object,
  onDone,
  onOpenChange,
  target,
}: NewViewDialogProps & { target: NewViewTarget }) => {
  const { viewType } = target;
  const workspace = useWorkspaceSlug();
  // Only what the type needs to work: its required options (a board's group-by field).
  const fields = useMemo(
    () => fieldsOfZodSchema(viewType.declaration.options).fields.filter((field) => field.required),
    [viewType],
  );
  // Pending until the object's views are read again, so the new view's tab is there to open.
  const create = useMutation(orpc.views.create.mutationOptions());
  const change = useMutation(orpc.views.update.mutationOptions());
  const pending = create.isPending || change.isPending;

  /** Null when the open view's draft didn't save: switching would remount it and drop it. */
  const save = async (name: string, options: JsonObject) => {
    if (target.kind === "change") {
      if ((await flush()) === "failed") {
        return null;
      }
      return change.mutateAsync({
        object: object.id,
        options,
        type: viewType.type,
        view: target.view.id,
        workspace,
      });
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
      try {
        const saved = await save(value.name, submittableValues(fields, value.options));
        if (saved) {
          onDone(saved.view.id);
          onOpenChange(false);
        }
      } catch {
        // Refused (the plugin was turned off, the field deleted meanwhile): the mutation's toast
        // says why, and the dialog stays open.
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

  const { title } = viewType.declaration;
  return (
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
              <field.TextField label="Name" autoFocus maxLength={80} disabled={pending} />
            )}
          </form.AppField>
        ) : null}
        {fields.map((field) => (
          <form.AppField key={field.key} name={`options.${field.key}`}>
            {() => <SchemaFieldInput attributes={attributes} disabled={pending} field={field} />}
          </form.AppField>
        ))}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <form.Subscribe selector={(state) => state.canSubmit}>
          {(canSubmit) => (
            <Button type="submit" loading={pending} disabled={attempted && !canSubmit}>
              {target.kind === "create" ? `Create ${title.toLowerCase()}` : "Change"}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
};

/** Also for a view switching to a type it has no options stored for ("Change to → Board"). */
export const NewViewDialog = (props: NewViewDialogProps) => {
  const { onOpenChange, target } = props;
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {target ? (
          <DialogBody key={`${target.kind}:${target.viewType.type}`} {...props} target={target} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
