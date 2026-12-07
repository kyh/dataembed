"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import type { ReactNode } from "react";
import { useState } from "react";
import { toast } from "sonner";

import type { SchemaAlter } from "./schema-change-state.ts";
import { SchemaPreviewPanel, useAlterPreview, useSchemaAlter } from "./schema-change.tsx";

export type AlterOps = SchemaAlter["ops"];

/** Who may alter a table, and whether its source and kind take it now. */
export const useMayAlter = (object: Pick<CrmObject, "takesColumns">) =>
  useMayCall(["schema", "alter"]) && object.takesColumns;

interface SchemaAlterDialogProps {
  children?: ReactNode;
  confirm: string;
  description: ReactNode;
  destructive?: boolean;
  object: Pick<CrmObject, "slug">;
  onDone?: () => void;
  onOpenChange: (open: boolean) => void;
  /** Null while the form doesn't make a change yet. */
  ops: AlterOps | null;
  title: string;
}

/**
 * Shows the statements the ops would run, says nothing undoes them, and runs exactly the ones
 * shown. A refusal stays in the dialog; a change that ran but wasn't set up closes it, warned.
 */
export const SchemaAlterDialog = ({
  children,
  confirm,
  description,
  destructive = false,
  object,
  onDone,
  onOpenChange,
  ops,
  title,
}: SchemaAlterDialogProps) => {
  const preview = useAlterPreview(ops === null ? null : { object: object.slug, ops });
  const alter = useSchemaAlter();

  const run = async () => {
    if (preview.kind !== "ready") {
      return;
    }

    const outcome = await alter.apply(preview);

    switch (outcome.kind) {
      case "applied": {
        break;
      }

      case "ran": {
        toast.warning(outcome.message);
        onOpenChange(false);

        return;
      }

      case "refused": {
        return;
      }

      default: {
        const exhaustive: never = outcome;
        throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
      }
    }

    toast.success(`${title}: done`);
    onOpenChange(false);
    onDone?.();
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      busy={alter.applying}
      onClose={() => {
        alter.reset();
      }}
      onSubmit={run}
      title={title}
      description={description}
      className="sm:max-w-lg"
      submit={
        <Button
          type="submit"
          variant={destructive ? "destructive" : "default"}
          disabled={preview.kind !== "ready"}
          loading={alter.applying}
        >
          {confirm}
        </Button>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {children}
        <SchemaPreviewPanel preview={preview} />
        <p className="text-xs text-muted-foreground">
          Nothing undoes a schema change: Undo doesn&apos;t reach it. It runs in one transaction,
          all of it or none.
        </p>
        <FieldError>{alter.refusalOf(preview)}</FieldError>
      </div>
    </FormDialog>
  );
};

interface AlterButtonProps extends Omit<
  SchemaAlterDialogProps,
  "children" | "onOpenChange" | "ops"
> {
  label: string;
  ops: AlterOps;
}

/** A button that opens the dialog for ops fixed in advance: a drop, a toggle. */
export const AlterButton = ({ label, ...dialog }: AlterButtonProps) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant={dialog.destructive === true ? "ghost" : "outline"}
        className={dialog.destructive === true ? "text-destructive" : undefined}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {open ? <SchemaAlterDialog {...dialog} onOpenChange={setOpen} /> : null}
    </>
  );
};
