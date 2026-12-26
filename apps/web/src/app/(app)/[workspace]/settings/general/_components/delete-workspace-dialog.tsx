"use client";

import { confirmsWorkspaceName } from "@repo/contract/workspace/display-name";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { deleteWorkspaceInput } from "@repo/contract/workspace/workspace-schema";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { useAppForm } from "@repo/ui/lib/form";
import { useSelector } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { focusHeadingOnRefusal } from "#/hooks/use-focus-heading-when-controls-go.ts";
import type { HeadingRef } from "#/hooks/use-focus-heading-when-controls-go.ts";
import { useLeaving } from "#/hooks/use-leaving.ts";
import { isRefusal, showError } from "#/lib/show-error.ts";
import { orpc } from "#/orpc/client.ts";

interface DeleteWorkspaceDialogProps {
  /**
   * General's heading: where focus goes once the dialog closes, or once a refusal takes it away
   * with the danger zone (the viewer is no longer an owner).
   */
  headingRef: HeadingRef;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspace: WorkspaceSummary["workspace"];
}

/**
 * Deleting a workspace can't be undone, so it asks for the workspace's name first: as shown, so
 * characters nobody sees needn't be typed (`confirmsWorkspaceName`, which the server checks the
 * typed text with too). Once deleted, the app opens another of the person's workspaces, or the
 * page that makes one when this was their last.
 */
export const DeleteWorkspaceDialog = ({
  headingRef,
  onOpenChange,
  open,
  workspace,
}: DeleteWorkspaceDialogProps) => {
  const slug = useWorkspaceSlug();
  const router = useRouter();

  const remove = useMutation(
    orpc.workspaces.delete.mutationOptions({
      meta: { errorToast: false },
      onError: (error) => {
        if (isRefusal(error)) {
          showError(error);
        }
      },
      onSettled: (_answer, error) => {
        focusHeadingOnRefusal(headingRef, error);
      },
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );

  const busy = useLeaving(remove);

  const form = useAppForm({
    defaultValues: { confirmName: "" },
    onSubmit: ({ value }) => {
      remove.mutate({ confirmName: value.confirmName, workspace: slug });
    },
    validators: { onSubmit: deleteWorkspaceInput },
  });

  const confirmed = useSelector(form.store, (state) =>
    confirmsWorkspaceName(state.values.confirmName, workspace.name),
  );

  return (
    <FormDialog
      finalFocus={headingRef}
      open={open}
      onOpenChange={onOpenChange}
      busy={busy}
      onClose={() => {
        form.reset();
        remove.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title={`Delete ${workspace.name}?`}
      description="Everyone loses access. Its members, invitations, objects, views, layouts, plugins, API keys, activity and demo databases are deleted; connected databases aren't touched. This can't be undone."
      submit={
        <Button type="submit" variant="destructive" disabled={!confirmed} loading={busy}>
          Delete workspace
        </Button>
      }
    >
      <FieldGroup>
        <form.AppField name="confirmName">
          {(field) => (
            <field.TextField
              label={
                <>
                  Type <span className="font-semibold">{workspace.name}</span> to confirm
                </>
              }
              labelClassName="block [overflow-wrap:anywhere]"
              required
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </form.AppField>
        {remove.error ? <FieldError>{remove.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};
