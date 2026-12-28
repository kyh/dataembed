"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { isRequiredOnCreate } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { FieldInput, useHost } from "@repo/plugin-sdk/app";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import { Spinner } from "@repo/ui/components/spinner";
import { busyClose } from "@repo/ui/lib/busy-close";
import { useState } from "react";

import { useRecordsGrid } from "./records-grid-context.tsx";

/** The fields a new record must be given: its table takes no row without them. */
export const fieldsToAskOnCreate = (fields: Iterable<Field>) =>
  [...fields].filter((field) => isRequiredOnCreate(field, field.writable));

type Draft = Readonly<Record<string, JsonValue>>;

const KEPT: FieldSaveResult = { kind: "saved" };

const isGiven = (value: JsonValue | undefined) =>
  value !== undefined && value !== null && value !== "";

const DraftField = ({
  field,
  onChange,
  value,
}: {
  field: Field;
  onChange: (value: JsonValue) => void;
  value: JsonValue;
}) => {
  const { fieldContext } = useRecordsGrid();
  const host = useHost();

  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-start gap-2">
      <dt
        className="flex h-8 items-center gap-1.5 truncate text-xs text-muted-foreground"
        title={field.description ?? field.label}
      >
        <Icon name={host.fields.type(field.type)?.icon} className="size-3.5 shrink-0" />
        <span className="truncate">{field.label}</span>
      </dt>
      <dd className="min-w-0 rounded-md bg-field shadow-(--edge) transition-shadow duration-140 hover:shadow-(--edge-hover)">
        <FieldInput
          field={{ ...field, writable: { ...field.writable, update: true } }}
          context={fieldContext}
          recordId=""
          value={value}
          onCommit={async (next) => {
            onChange(next);

            return await Promise.resolve(KEPT);
          }}
        />
      </dd>
    </div>
  );
};

/**
 * Asks for the fields a new record can't be added without (`fieldsToAskOnCreate`), then adds it
 * through `onCreate`, whose refusal is its own error toast and keeps the dialog open. Inside a
 * records grid: its editors read the grid's labels.
 */
export const NewRecordDialog = ({
  fields,
  object,
  onClose,
  onCreate,
}: {
  fields: readonly Field[];
  object: DataObject;
  onClose: () => void;
  onCreate: (values: Draft) => Promise<void>;
}) => {
  const [draft, setDraft] = useState<Draft>({});
  const [step, setStep] = useState<"filling" | "missing" | "creating">("filling");
  const creating = step === "creating";
  const missing = fields.filter((field) => !isGiven(draft[field.id]));
  const noun = object.labelSingular.toLowerCase();
  const close = busyClose({ busy: creating, onClose });

  const create = async () => {
    if (missing.length > 0) {
      setStep("missing");

      return;
    }

    setStep("creating");

    try {
      await onCreate(draft);
    } catch {
      setStep("filling");
    }
  };

  return (
    <Dialog open {...close.root}>
      <DialogContent className="sm:max-w-md" {...close.content}>
        <DialogHeader>
          <DialogTitle>New {noun}</DialogTitle>
          <DialogDescription>
            Your database takes no {noun} without{" "}
            {fields.length === 1 ? "this field" : "these fields"}. The rest can be filled in after.
          </DialogDescription>
        </DialogHeader>
        <dl className="flex flex-col gap-2">
          {fields.map((field) => (
            <DraftField
              key={field.id}
              field={field}
              value={draft[field.id] ?? null}
              onChange={(value) => {
                setDraft((before) => ({ ...before, [field.id]: value }));
              }}
            />
          ))}
        </dl>
        {step === "missing" && missing.length > 0 ? (
          <FieldError>Fill in {missing.map((field) => field.label).join(", ")} first.</FieldError>
        ) : null}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={close.closeDisabled}
            onClick={() => {
              close.cancel();
            }}
          >
            Cancel
          </Button>
          <Button
            disabled={creating}
            onClick={() => {
              void create();
            }}
          >
            {creating ? <Spinner data-icon="inline-start" /> : null}
            Add {noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
