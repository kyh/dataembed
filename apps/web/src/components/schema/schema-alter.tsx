"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { toast } from "@repo/ui/components/sonner";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, skipToken, useMutation, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useState } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { SchemaPreviewPanel } from "./schema-change";
import type { SchemaAlter } from "./schema-change-state";
import { failedOutcomeOf, previewStateOf } from "./schema-change-state";

export type AlterOps = SchemaAlter["ops"];

const useAlterPreview = (object: string, ops: AlterOps | null) => {
  const workspace = useWorkspaceSlug();
  const change = ops === null ? null : { object, ops };
  const text = change === null ? null : JSON.stringify(change);
  const [settledText] = useDebouncedValue(text, { wait: 300 });
  const settled = change !== null && settledText === text ? change : null;

  const answer = useQuery({
    ...orpc.schema.previewAlter.queryOptions({
      input: settled === null ? skipToken : { ...settled, workspace },
    }),
    placeholderData: keepPreviousData,
  });

  return previewStateOf(change, settled, answer);
};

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
  const workspace = useWorkspaceSlug();
  const preview = useAlterPreview(object.slug, ops);
  const alter = useMutation(orpc.schema.alter.mutationOptions({ meta: { errorToast: false } }));

  const run = () => {
    if (preview.kind !== "ready") {
      return;
    }

    alter.mutate(
      { ...preview.change, workspace },
      {
        onError: (error) => {
          if (failedOutcomeOf(error).kind === "ran") {
            toast.warning(error.message);
            onOpenChange(false);
          }
        },
        onSuccess: () => {
          toast.success(`${title}: done`);
          onOpenChange(false);
          onDone?.();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      busy={alter.isPending}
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
          loading={alter.isPending}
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
        {alter.error ? <FieldError>{alter.error.message}</FieldError> : null}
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
