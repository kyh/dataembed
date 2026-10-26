"use client";

import { useEffect, useId, useRef, useState } from "react";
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import type { InvitedRole } from "@repo/contract/workspace/workspace-schema";

import { isStandingRefusal } from "./auth-result";
import { InvitationLinkBox } from "./invitation-link-box";
import { LocalDate } from "./local-date";
import {
  INVITED_ROLES,
  invitationLink,
  invitedRoleSchema,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  roleInSentence,
} from "./team-labels";
import { useInviteMember } from "./use-team-mutations";

interface SentInvitation {
  email: string;
  expiresAt: Date | string;
  id: string;
}

/**
 * What replaces the form once the invitation exists: its link to copy. Focus moves to its title,
 * since the form's controls that held it are gone, so a screen reader announces the result.
 */
const InvitationReady = ({
  invitation,
  onDone,
  onInviteAnother,
  origin,
  role,
  workspaceName,
}: {
  invitation: SentInvitation;
  onDone: () => void;
  onInviteAnother: () => void;
  origin: string;
  role: InvitedRole;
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
          {invitation.email} can join {workspaceName} as {roleInSentence(role)} with this link.
          Share this link if the email doesn&apos;t arrive.
        </DialogDescription>
      </DialogHeader>
      {/* `min-w-0`: the dialog is a grid, and a long link must scroll rather than widen it. */}
      <div className="flex min-w-0 flex-col gap-2">
        <InvitationLinkBox
          link={invitationLink(origin, invitation.id)}
          label={`Copy the invitation link for ${invitation.email}`}
        />
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          It works until <LocalDate value={new Date(invitation.expiresAt).toISOString()} />, for{" "}
          {invitation.email} only.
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

interface InviteDialogProps {
  /** Where focus goes once the dialog closes: the button that opened it may be gone by then. */
  finalFocus?: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** The workspace the page shows; the invitation is to it. */
  organizationId: string;
  /** The app's origin, for the invitation's link. */
  origin: string;
  workspaceName: string;
}

/**
 * Invite someone by email as a member or an admin, then show the invitation's link to copy. The
 * link is shown whether or not an email went out: this page can't know that delivery worked. A
 * refusal because the viewer may no longer invite (`isStandingRefusal`) keeps its message and
 * leaves only Close: sending again would be refused again.
 */
export const InviteDialog = ({
  finalFocus,
  onOpenChange,
  open,
  organizationId,
  origin,
  workspaceName,
}: InviteDialogProps) => {
  const emailId = useId();
  const roleId = useId();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitedRole>("member");
  const invite = useInviteMember(organizationId);
  const refused = invite.error !== null && isStandingRefusal(invite.error);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Send held focus, and is gone: Close takes it.
  useEffect(() => {
    if (refused) {
      closeRef.current?.focus();
    }
  }, [refused]);

  const reset = () => {
    setEmail("");
    setRole("member");
    invite.reset();
  };

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      reset();
    }
  };

  const invitation = invite.data;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" finalFocus={finalFocus}>
        {invitation ? (
          <InvitationReady
            invitation={invitation}
            onDone={() => close(false)}
            onInviteAnother={reset}
            origin={origin}
            role={role}
            workspaceName={workspaceName}
          />
        ) : (
          // `min-w-0` down the grid: a long workspace name wraps instead of widening the dialog.
          <form
            className="grid min-w-0 gap-6 *:min-w-0"
            onSubmit={(event) => {
              event.preventDefault();
              if (!refused) {
                invite.mutate({ email: email.trim(), role });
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
              <Field>
                <FieldLabel htmlFor={emailId}>Email</FieldLabel>
                <Input
                  id={emailId}
                  type="email"
                  value={email}
                  disabled={refused}
                  required
                  maxLength={254}
                  autoComplete="off"
                  placeholder="ada@example.com"
                  onChange={(event) => setEmail(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={roleId}>Role</FieldLabel>
                <Select
                  value={role}
                  disabled={refused}
                  onValueChange={(next) => {
                    const chosen = invitedRoleSchema.safeParse(next);
                    if (chosen.success) {
                      setRole(chosen.data);
                    }
                  }}
                >
                  <SelectTrigger id={roleId} className="w-40">
                    <SelectValue>{ROLE_LABELS[role]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {INVITED_ROLES.map((option) => (
                      <SelectItem key={option} value={option}>
                        {ROLE_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>{ROLE_DESCRIPTIONS[role]}</FieldDescription>
              </Field>
              {invite.error ? <FieldError>{invite.error.message}</FieldError> : null}
            </FieldGroup>
            <DialogFooter>
              {refused ? (
                <Button ref={closeRef} type="button" onClick={() => close(false)}>
                  Close
                </Button>
              ) : (
                <>
                  <Button type="button" variant="ghost" onClick={() => close(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={email.trim().length === 0}
                    loading={invite.isPending}
                  >
                    Send invitation
                  </Button>
                </>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
