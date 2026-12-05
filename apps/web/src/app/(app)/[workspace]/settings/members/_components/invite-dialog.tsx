"use client";

import type {
  CreateInvitationInput,
  SentInvitation,
} from "@repo/contract/invitation/invitation-schema";
import { createInvitationInput } from "@repo/contract/invitation/invitation-schema";
import { roleInSentence } from "@repo/contract/member/member-schema";
import { Button } from "@repo/ui/components/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { RefObject } from "react";

import { CodeSnippet } from "#/components/app/code-snippet.tsx";
import { LocalDate } from "#/components/app/local-date.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import {
  INVITATION_EMAIL_NOTES,
  INVITED_ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from "#/components/workspace/role-labels.ts";
import { isRefusal } from "#/lib/show-error.ts";
import { orpc } from "#/orpc/client.ts";

const InvitationReady = ({
  onInviteAnother,
  sent: { emailDelivery, invitation },
  workspaceName,
}: {
  onInviteAnother: () => void;
  sent: SentInvitation;
  workspaceName: string;
}) => {
  const titleRef = useRef<HTMLHeadingElement>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus, which moves to the title as this mounts: the form's controls that held it are gone, and the title isn't there yet when the invitation is answered
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <>
      <DialogHeader className="min-w-0">
        <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
          Invitation ready
        </DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {invitation.email} can join {workspaceName} as {roleInSentence(invitation.role)} with this
          link. {INVITATION_EMAIL_NOTES[emailDelivery]}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-2">
        <CodeSnippet
          code={invitation.url}
          label={`Copy the invitation link for ${invitation.email}`}
        />
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          It works until <LocalDate value={invitation.expiresAt} />, for {invitation.email} only.
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onInviteAnother}>
          Invite someone else
        </Button>
        <DialogClose render={<Button type="button" />}>Done</DialogClose>
      </DialogFooter>
    </>
  );
};

const NO_INVITE: CreateInvitationInput = { email: "", role: "member" };

interface InviteDialogProps {
  /** Where focus goes once the dialog closes: the button that opened it may be gone by then. */
  finalFocus?: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspaceName: string;
}

/**
 * The link shows whatever became of the email, which the answer's `emailDelivery` tells. A refusal
 * of the viewer's standing (`isRefusal`) leaves only Close: sending again would be refused again.
 */
export const InviteDialog = ({
  finalFocus,
  onOpenChange,
  open,
  workspaceName,
}: InviteDialogProps) => {
  const workspace = useWorkspaceSlug();

  const invite = useMutation(
    orpc.invitations.create.mutationOptions({ meta: { errorToast: false } }),
  );

  const refused = invite.error !== null && isRefusal(invite.error);

  const form = useAppForm({
    defaultValues: NO_INVITE,
    onSubmit: ({ value }) => {
      invite.mutate({ email: value.email.trim(), role: value.role, workspace });
    },
    validators: { onSubmit: createInvitationInput },
  });

  const reset = () => {
    form.reset();
    invite.reset();
  };

  return (
    <FormDialog
      busy={invite.isPending}
      finalFocus={finalFocus}
      open={open}
      onOpenChange={onOpenChange}
      onClose={reset}
      onSubmit={() => {
        if (!refused) {
          void form.handleSubmit();
        }
      }}
      title="Invite people"
      description={`You get a link to ${workspaceName} to share with them; we email it too when this deployment sends email.`}
      footer={
        refused ? (
          <DialogClose render={<Button autoFocus type="button" />}>Close</DialogClose>
        ) : undefined
      }
      submit={
        <form.Subscribe
          selector={(state) => state.canSubmit && state.values.email.trim().length > 0}
        >
          {(canSend) => (
            <Button type="submit" disabled={!canSend} loading={invite.isPending}>
              Send invitation
            </Button>
          )}
        </form.Subscribe>
      }
      done={
        invite.data ? (
          <InvitationReady
            onInviteAnother={reset}
            sent={invite.data}
            workspaceName={workspaceName}
          />
        ) : null
      }
    >
      <FieldGroup>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Email"
              type="email"
              disabled={refused || invite.isPending}
              required
              maxLength={254}
              autoComplete="off"
              placeholder="ada@example.com"
            />
          )}
        </form.AppField>
        <form.AppField name="role">
          {(field) => (
            <field.SelectField
              label="Role"
              disabled={refused || invite.isPending}
              options={INVITED_ROLES.map((option) => ({
                label: ROLE_LABELS[option],
                value: option,
              }))}
              triggerClassName="w-40"
              description={ROLE_DESCRIPTIONS[field.state.value]}
            />
          )}
        </form.AppField>
        {invite.error ? <FieldError>{invite.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};
