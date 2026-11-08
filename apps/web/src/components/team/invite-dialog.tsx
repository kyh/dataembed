"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";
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

import type { InviteInput, PendingInvitation } from "@repo/contract/workspace/workspace-schema";
import {
  invitationLink,
  inviteInput,
  roleInSentence,
} from "@repo/contract/workspace/workspace-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { isRefusal } from "@/lib/show-error";

import { InvitationLinkBox } from "./invitation-link-box";
import { LocalDate } from "./local-date";
import { INVITED_ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS } from "./team-labels";
import { useInviteMember } from "./use-team-mutations";

/**
 * What replaces the form once the invitation exists: its link to copy. Focus moves to its title,
 * since the form's controls that held it are gone, so a screen reader announces the result.
 */
const InvitationReady = ({
  invitation,
  onDone,
  onInviteAnother,
  origin,
  workspaceName,
}: {
  invitation: PendingInvitation;
  onDone: () => void;
  onInviteAnother: () => void;
  origin: string;
  workspaceName: string;
}) => {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  return (
    <>
      {/* `min-w-0` and wrapping anywhere: a long email or name mustn't widen the dialog. */}
      <DialogHeader className="min-w-0">
        <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
          Invitation ready
        </DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {invitation.email} can join {workspaceName} as {roleInSentence(invitation.role)} with this
          link. Share this link if the email doesn&apos;t arrive.
        </DialogDescription>
      </DialogHeader>
      {/* `min-w-0`: the dialog is a grid, and a long link must scroll rather than widen it. */}
      <div className="flex min-w-0 flex-col gap-2">
        <InvitationLinkBox
          link={invitationLink(origin, invitation.id)}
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
  /** The app's origin, for the invitation's link. */
  origin: string;
  workspaceName: string;
}

/**
 * Invite someone by email as a member or an admin, then show the invitation's link to copy. The
 * link is shown whether or not an email went out: this page can't know that delivery worked. A
 * refusal because the viewer may no longer invite (`isRefusal`) keeps its message and
 * leaves only Close: sending again would be refused again.
 */
export const InviteDialog = ({
  finalFocus,
  onOpenChange,
  open,
  origin,
  workspaceName,
}: InviteDialogProps) => {
  const workspace = useWorkspaceSlug();
  const invite = useInviteMember();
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

  const invitation = invite.data?.invitation;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" finalFocus={finalFocus}>
        {invitation ? (
          <InvitationReady
            invitation={invitation}
            onDone={() => close(false)}
            onInviteAnother={reset}
            origin={origin}
            workspaceName={workspaceName}
          />
        ) : (
          // `min-w-0` down the grid: a long workspace name wraps instead of widening the dialog.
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
                They get an email with a link to join {workspaceName}, and you get the link to share
                yourself.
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
                // Send held focus, and is gone: Close takes it.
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
