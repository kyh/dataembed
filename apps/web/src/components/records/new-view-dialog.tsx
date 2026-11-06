"use client";

import { useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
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
import { Field, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group";
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { View, ViewSharedConfig } from "@repo/contract/crm/view-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { SchemaFields } from "@/components/forms/json-schema-form";
import { fieldError, initialValuesOf, parseObjectSchema } from "@/components/forms/json-schema";
import { orpc } from "@/orpc/client";
import { readsRefreshed } from "@/orpc/mutation-effects";
import type { ClientViewType } from "@/plugins/registry";

/** What the dialog makes: a new view of a type, or an existing view switched to another type. */
export type NewViewTarget =
  | { kind: "create"; viewType: ClientViewType }
  | { kind: "change"; view: View; viewType: ClientViewType };

/** The JSON Schema (input side) of a view type's options. */
const optionsSchemaOf = (viewType: ClientViewType): JsonObject =>
  jsonObjectSchema.parse(z.toJSONSchema(viewType.declaration.options, { io: "input" }));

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

type Audience = "everyone" | "me";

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
  const nameId = useId();
  const schema = useMemo(() => optionsSchemaOf(viewType), [viewType]);
  // Only what the type needs to work: its required options (a board's group-by field).
  const fields = useMemo(
    () => parseObjectSchema(schema).fields.filter((field) => field.required),
    [schema],
  );
  const [name, setName] = useState(viewType.declaration.title);
  const [audience, setAudience] = useState<Audience>("everyone");
  const [options, setOptions] = useState<JsonObject>(() => initialValuesOf(fields));
  const [attempted, setAttempted] = useState(false);
  const valid =
    fields.every((field) => fieldError(field, options[field.key]) === null) &&
    (target.kind === "change" || name.trim() !== "");

  // Pending until the object's views are read again, so the new view's tab is there to open.
  const create = useMutation(
    orpc.views.create.mutationOptions({
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null ? readsRefreshed(client, [orpc.objects.get.key()]) : undefined,
    }),
  );
  const change = useMutation(orpc.views.update.mutationOptions());
  const pending = create.isPending || change.isPending;

  /** Makes the view, or switches the open one (after saving what it has pending). */
  const save = async () => {
    if (target.kind === "change") {
      await flush();
      return change.mutateAsync({
        object: object.id,
        options,
        type: viewType.type,
        view: target.view.id,
      });
    }
    return create.mutateAsync({
      config,
      name: name.trim(),
      object: object.id,
      options,
      personal: audience === "me",
      type: viewType.type,
    });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (!valid || pending) {
      return;
    }
    try {
      const { view } = await save();
      onDone(view.id);
      onOpenChange(false);
    } catch {
      // Refused (the plugin was turned off, the field deleted meanwhile): the mutation's toast
      // says why, and the dialog stays open.
    }
  };

  const { title } = viewType.declaration;
  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        void submit(event);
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
          <Field>
            <FieldLabel htmlFor={nameId}>Name</FieldLabel>
            <Input
              id={nameId}
              autoFocus
              value={name}
              maxLength={80}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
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
        {target.kind === "create" ? (
          <Field>
            <FieldLabel>Who sees it</FieldLabel>
            <ToggleGroup
              variant="outline"
              spacing={0}
              value={[audience]}
              onValueChange={(value) => {
                const [picked] = value;
                if (picked === "everyone" || picked === "me") {
                  setAudience(picked);
                }
              }}
            >
              <ToggleGroupItem value="everyone">Everyone</ToggleGroupItem>
              <ToggleGroupItem value="me">Just me</ToggleGroupItem>
            </ToggleGroup>
          </Field>
        ) : null}
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button type="submit" loading={pending} disabled={attempted && !valid}>
          {target.kind === "create" ? `Create ${title.toLowerCase()}` : "Change"}
        </Button>
      </DialogFooter>
    </form>
  );
};

/**
 * Asks what a view of a type needs before it is made: its name, its required options (a board's
 * group-by field, picked among the object's select fields) and who sees it. Also asks a view's
 * options when it switches to a type it has none stored for ("Change to → Board").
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
