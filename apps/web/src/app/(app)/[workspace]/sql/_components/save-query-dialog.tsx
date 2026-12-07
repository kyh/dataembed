"use client";

import type { SavedQuery } from "@repo/contract/saved-query/saved-query-schema";
import { saveQueryInput } from "@repo/contract/saved-query/saved-query-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { orpc } from "#/orpc/client.ts";

const queryName = contractRule(
  saveQueryInput.shape.name,
  "Enter a name of at most 100 characters.",
);

interface SaveQueryDialogProps {
  dataSource: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (query: SavedQuery) => void;
  open: boolean;
  /** The saved query the editor holds, which saving changes unless saved as a new one. */
  opened: SavedQuery | null;
  sql: string;
}

const descriptionOf = (opened: SavedQuery | null, mayShare: boolean) => {
  if (opened?.source === "everyone" && !mayShare) {
    return "It's saved for everyone: saving keeps a version of your own, and everyone else keeps theirs.";
  }

  return mayShare
    ? "Just for you, unless you save it for everyone."
    : "Just for you: only owners and admins save queries for everyone.";
};

/** Names the editor's text and keeps it: Just me, or for an admin, everyone's. */
export const SaveQueryDialog = ({
  dataSource,
  onOpenChange,
  onSaved,
  open,
  opened,
  sql,
}: SaveQueryDialogProps) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayShare = useMayCall(["savedQueries", "saveForEveryone"]);

  const saved = {
    onSuccess: ({ activityIds, query }: { activityIds: readonly string[]; query: SavedQuery }) => {
      onSaved(query);
      onOpenChange(false);
      offerUndo(`Saved “${query.name}”`, activityIds);
    },
  };

  const mine = useMutation(
    orpc.savedQueries.save.mutationOptions({ meta: { errorToast: false }, ...saved }),
  );

  const everyone = useMutation(
    orpc.savedQueries.saveForEveryone.mutationOptions({ meta: { errorToast: false }, ...saved }),
  );

  const form = useAppForm({
    defaultValues: {
      asNew: false,
      forEveryone: mayShare && opened?.source === "everyone",
      name: opened?.name ?? "",
    },
    onSubmit: ({ value }) => {
      const input = {
        dataSource,
        id: value.asNew ? undefined : opened?.id,
        name: value.name.trim(),
        sql,
        workspace,
      };

      if (mayShare && value.forEveryone) {
        everyone.mutate(input);
      } else {
        mine.mutate(input);
      }
    },
  });

  const busy = mine.isPending || everyone.isPending;
  const { error } = mine.submittedAt > everyone.submittedAt ? mine : everyone;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      onClose={() => {
        form.reset();
        mine.reset();
        everyone.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title={opened ? `Save “${opened.name}”` : "Save the query"}
      description={descriptionOf(opened, mayShare)}
      submit={
        <form.Subscribe selector={(state) => state.values.name.trim().length > 0}>
          {(named) => (
            <Button type="submit" disabled={!named} loading={busy}>
              Save
            </Button>
          )}
        </form.Subscribe>
      }
    >
      <FieldGroup>
        <form.AppField name="name" validators={{ onChange: queryName }}>
          {(field) => (
            <field.TextField label="Name" placeholder="Open deals by stage" autoComplete="off" />
          )}
        </form.AppField>
        {opened ? (
          <form.AppField name="asNew">
            {(field) => <field.CheckboxField label="Save as a new query" />}
          </form.AppField>
        ) : null}
        {mayShare ? (
          <form.AppField name="forEveryone">
            {(field) => (
              <field.CheckboxField
                label="Save for everyone"
                description="Everyone in the workspace sees it; only owners and admins change it."
              />
            )}
          </form.AppField>
        ) : null}
        {error ? <FieldError>{error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};
