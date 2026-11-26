"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { MAX_SEED_RECORDS, seedRecordsInput } from "@repo/contract/record/record-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";

import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

interface SeedForm {
  count: number | null;
}

const SEED_DEFAULTS: SeedForm = { count: 50 };

const COUNT_RULE = `Enter a whole number from 1 to ${MAX_SEED_RECORDS.toLocaleString("en-US")}.`;

const countProblem = ({ value }: { value: number | null }) =>
  seedRecordsInput.shape.count.safeParse(value).success ? undefined : COUNT_RULE;

interface SeedDialogProps {
  object: CrmObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Generates test records of the object, with Undo for the whole run. */
export const SeedDialog = ({ object, onOpenChange, open }: SeedDialogProps) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const plural = object.labelPlural.toLowerCase();

  const seed = useMutation(
    orpc.records.seed.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ activityIds, created, stoppedBy }) => {
        onOpenChange(false);
        const seeded = `Seeded ${formatCount(created)} test ${pluralNoun(created, "record")}`;

        if (stoppedBy !== null) {
          toast.warning(`${seeded}, then stopped: ${stoppedBy}`);
        }

        offerUndo(seeded, activityIds);
      },
    }),
  );

  const form = useAppForm({
    defaultValues: SEED_DEFAULTS,
    onSubmit: ({ value }) => {
      if (value.count !== null) {
        seed.mutate({ count: value.count, object: object.id, workspace });
      }
    },
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={seed.isPending}
      onClose={() => {
        form.reset();
        seed.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title={`Seed test ${plural}`}
      description={`Adds made-up ${plural} to the table, each value fitting its field: a select's options, a reference to existing records. Undo removes them all while none was changed.`}
      submit={
        <form.Subscribe selector={(state) => state.canSubmit}>
          {(canSubmit) => (
            <Button type="submit" disabled={!canSubmit} loading={seed.isPending}>
              Seed
            </Button>
          )}
        </form.Subscribe>
      }
    >
      <FieldGroup>
        <form.AppField name="count" validators={{ onChange: countProblem }}>
          {(field) => (
            <field.NumberField
              label="How many"
              description={`Up to ${MAX_SEED_RECORDS.toLocaleString("en-US")} at a time.`}
              min={1}
              max={MAX_SEED_RECORDS}
              step={1}
            />
          )}
        </form.AppField>
        {seed.error ? <FieldError>{seed.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};
