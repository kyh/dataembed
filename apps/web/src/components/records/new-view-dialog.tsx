"use client";

import { useMemo, useState } from "react";
import { useStore } from "@tanstack/react-form";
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
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { View, ViewSharedConfig } from "@repo/contract/crm/view-schema";
import { createViewInput } from "@repo/contract/crm/view-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { contractRule } from "@/components/forms/contract-rule";
import { SchemaFields } from "@/components/forms/json-schema-form";
import { fieldError, initialValuesOf, parseObjectSchema } from "@/components/forms/json-schema";
import { orpc } from "@/orpc/client";
import type { ClientViewType } from "@/plugins/registry";

/** What the dialog makes: a new view of a type, or an existing view switched to another type. */
export type NewViewTarget =
  | { kind: "create"; viewType: ClientViewType }
  | { kind: "change"; view: View; viewType: ClientViewType };

/** The JSON Schema (input side) of a view type's options. */
const optionsSchemaOf = (viewType: ClientViewType): JsonObject =>
  jsonObjectSchema.parse(z.toJSONSchema(viewType.declaration.options, { io: "input" }));

/** A new view's name: what `views.create` takes, said in the form's words. */
const viewName = contractRule(createViewInput.shape.name, "Enter a name.");

interface NewViewDialogProps {
  attributes: readonly Attribute[];
  /** The shared parts a new view starts from (the view open now). */
  config: ViewSharedConfig;
  /** Saves the open view's pending changes, before its type is switched. */
  flush: () => Promise<void>;
  object: CrmObject;
  /** The view made or switched, to open. */
  onDone: (viewId: string) => void;
  onOpenChange: (open: boolean) => void;
  target: NewViewTarget | null;
}

const DialogBody = ({
  attributes,
  config,
  flush,
  object,
  onDone,
  onOpenChange,
  target,
}: NewViewDialogProps & { target: NewViewTarget }) => {
  const { viewType } = target;
  const workspace = useWorkspaceSlug();
  const schema = useMemo(() => optionsSchemaOf(viewType), [viewType]);
  // Only what the type needs to work: its required options (a board's group-by field).
  const fields = useMemo(
    () => parseObjectSchema(schema).fields.filter((field) => field.required),
    [schema],
  );
  // Outside the form's values: TanStack Form's field paths can't be typed over a JSON value.
  const [options, setOptions] = useState<JsonObject>(() => initialValuesOf(fields));
  const optionsComplete = fields.every((field) => fieldError(field, options[field.key]) === null);
  // Pending until the object's views are read again, so the new view's tab is there to open.
  const create = useMutation(orpc.views.create.mutationOptions());
  const change = useMutation(orpc.views.update.mutationOptions());
  const pending = create.isPending || change.isPending;

  /** Makes the view, or switches the open one (after saving what it has pending). */
  const save = async (name: string) => {
    if (target.kind === "change") {
      await flush();
      return change.mutateAsync({
        object: object.id,
        options,
        type: viewType.type,
        view: target.view.id,
        workspace,
      });
    }
    return create.mutateAsync({
      config,
      name: name.trim(),
      object: object.id,
      options,
      type: viewType.type,
      workspace,
    });
  };

  const form = useAppForm({
    defaultValues: { name: viewType.declaration.title },
    onSubmit: async ({ value }) => {
      if (!optionsComplete) {
        return;
      }
      try {
        const { view } = await save(value.name);
        onDone(view.id);
        onOpenChange(false);
      } catch {
        // Refused (the plugin was turned off, the field deleted meanwhile): the mutation's toast
        // says why, and the dialog stays open.
      }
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
        {fields.length > 0 ? (
          <SchemaFields
            attributes={attributes}
            fields={fields}
            values={options}
            onChange={setOptions}
            disabled={pending}
            showErrors={attempted}
          />
        ) : null}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <form.Subscribe selector={(state) => state.canSubmit}>
          {(canSubmit) => (
            <Button
              type="submit"
              loading={pending}
              disabled={attempted && !(canSubmit && optionsComplete)}
            >
              {target.kind === "create" ? `Create ${title.toLowerCase()}` : "Change"}
            </Button>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
};

/**
 * Asks what a view of a type needs before it is made: its name and its required options (a
 * board's group-by field, picked among the object's select fields). Also asks a view's options
 * when it switches to a type it has none stored for ("Change to → Board").
 */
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
