"use client";

import { useState } from "react";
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

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isRequiredOnCreate } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { FieldInput, useHost } from "@repo/plugin-sdk/app";
import type { FieldSaveResult } from "@repo/plugin-sdk/contributions/panels";

import { useRecordsGrid } from "./records-context";

/** The fields a new record must be given: its table takes no row without them. */
export const fieldsToAskOnCreate = (attributes: Iterable<Attribute>): Attribute[] =>
  [...attributes].filter((attribute) => isRequiredOnCreate(attribute, attribute.writable));

type Draft = Readonly<Record<string, JsonValue>>;

const KEPT: FieldSaveResult = { kind: "saved" };

const isGiven = (value: JsonValue | undefined) =>
  value !== undefined && value !== null && value !== "";

const DraftField = ({
  attribute,
  onChange,
  value,
}: {
  attribute: Attribute;
  onChange: (value: JsonValue) => void;
  value: JsonValue;
}) => {
  const { fieldContext, rememberLabel } = useRecordsGrid();
  const host = useHost();
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-start gap-2">
      <dt
        className="flex h-8 items-center gap-1.5 truncate text-xs text-muted-foreground"
        title={attribute.description ?? attribute.label}
      >
        <Icon name={host.fields.type(attribute.type)?.icon} className="size-3.5 shrink-0" />
        <span className="truncate">{attribute.label}</span>
      </dt>
      <dd className="min-w-0 rounded-md border">
        <FieldInput
          // A draft's field is editable wherever a create writes it, a key column's included.
          attribute={{ ...attribute, writable: { ...attribute.writable, update: true } }}
          context={fieldContext}
          recordId=""
          value={value}
          onCommit={(next, label) => {
            const targetId = attribute.config.reference?.targetObjectId;
            if (label !== undefined && targetId !== undefined && next !== null) {
              rememberLabel(targetId, String(next), label);
            }
            onChange(next);
            return Promise.resolve(KEPT);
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
  fields: readonly Attribute[];
  object: CrmObject;
  onClose: () => void;
  onCreate: (values: Draft) => Promise<void>;
}) => {
  const [draft, setDraft] = useState<Draft>({});
  const [step, setStep] = useState<"filling" | "missing" | "creating">("filling");
  const creating = step === "creating";
  const missing = fields.filter((field) => !isGiven(draft[field.id]));
  const noun = object.labelSingular.toLowerCase();
  // Never disabled for a missing field: a text editor keeps its value until it's left, which
  // pressing this button does.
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !creating) {
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!creating}>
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
              attribute={field}
              value={draft[field.id] ?? null}
              onChange={(value) => setDraft((before) => ({ ...before, [field.id]: value }))}
            />
          ))}
        </dl>
        {step === "missing" && missing.length > 0 ? (
          <FieldError>Fill in {missing.map((field) => field.label).join(", ")} first.</FieldError>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" disabled={creating} onClick={onClose}>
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
