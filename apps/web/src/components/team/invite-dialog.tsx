"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";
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
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import type { InviteInput, SentInvitation } from "@repo/contract/workspace/workspace-schema";
import { inviteInput, roleInSentence } from "@repo/contract/workspace/workspace-schema";
import { CodeSnippet } from "@/components/app/code-snippet";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { isRefusal } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import { LocalDate } from "./local-date";
import {
  INVITATION_EMAIL_NOTES,
  INVITED_ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from "./team-labels";

const InvitationReady = ({
  onDone,
  onInviteAnother,
  origin,
  sent: { emailDelivery, invitation },
  workspaceName,
}: {
  onDone: () => void;
  onInviteAnother: () => void;
  origin: string;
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
          code={invitationLink(origin, invitation.id)}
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
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
};

const NO_INVITE: InviteInput = { email: "", role: "member" };

interface InviteDialogProps {
  /** Where focus goes once the dialog closes: the button that opened it may be gone by then. */
  finalFocus?: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  origin: string;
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
  origin,
  workspaceName,
}: InviteDialogProps) => {
  const workspace = useWorkspaceSlug();
  const invite = useMutation(
    orpc.workspace.invite.mutationOptions({ meta: { errorToast: false } }),
  );
  const refused = invite.error !== null && isRefusal(invite.error);
  const form = useAppForm({
    defaultValues: NO_INVITE,
    onSubmit: ({ value }) => {
      invite.mutate({ email: value.email.trim(), role: value.role, workspace });
    },
    // On submit only, so a flagged address is cleared by the next keystroke: a blur check would
    // keep Send disabled while the address is being fixed.
    validators: { onSubmit: inviteInput },
  });

  const reset = () => {
    form.reset();
    invite.reset();
  };

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" finalFocus={finalFocus}>
        {invite.data ? (
          <InvitationReady
            onDone={() => close(false)}
            onInviteAnother={reset}
            origin={origin}
            sent={invite.data}
            workspaceName={workspaceName}
          />
        ) : (
          <form
            className="grid min-w-0 gap-6 *:min-w-0"
            onSubmit={(event) => {
              event.preventDefault();
              if (!refused) {
                void form.handleSubmit();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>Invite people</DialogTitle>
              <DialogDescription className="[overflow-wrap:anywhere]">
                You get a link to {workspaceName} to share with them; we email it too when this
                deployment sends email.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <form.AppField name="email">
                {(field) => (
                  <field.TextField
                    label="Email"
                    type="email"
                    disabled={refused}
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
                    disabled={refused}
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
            <DialogFooter>
              {refused ? (
                <Button autoFocus type="button" onClick={() => close(false)}>
                  Close
                </Button>
              ) : (
                <>
                  <Button type="button" variant="ghost" onClick={() => close(false)}>
                    Cancel
                  </Button>
                  <form.Subscribe
                    selector={(state) => state.canSubmit && state.values.email.trim().length > 0}
                  >
                    {(canSend) => (
                      <Button type="submit" disabled={!canSend} loading={invite.isPending}>
                        Send invitation
                      </Button>
                    )}
                  </form.Subscribe>
                </>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
