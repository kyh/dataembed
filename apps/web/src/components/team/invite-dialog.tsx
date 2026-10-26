"use client";

import { useId, useState } from "react";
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

interface InviteDialogProps {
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
 * link is shown whether or not an email went out: this page can't know that delivery worked.
 */
export const InviteDialog = ({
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
      <DialogContent className="sm:max-w-md">
        {invitation ? (
          <>
            <DialogHeader>
              <DialogTitle>Invitation ready</DialogTitle>
              <DialogDescription>
                {invitation.email} can join {workspaceName} as {roleInSentence(role)} with this
                link. Share this link if the email doesn&apos;t arrive.
              </DialogDescription>
            </DialogHeader>
            {/* `min-w-0`: the dialog is a grid, and a long link must scroll rather than widen it. */}
            <div className="flex min-w-0 flex-col gap-2">
              <InvitationLinkBox
                link={invitationLink(origin, invitation.id)}
                label={`Copy the invitation link for ${invitation.email}`}
              />
              <p className="text-xs text-muted-foreground">
                It works until <LocalDate value={new Date(invitation.expiresAt).toISOString()} />,
                for {invitation.email} only.
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={reset}>
                Invite someone else
              </Button>
              <Button type="button" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              invite.mutate({ email: email.trim(), role });
            }}
          >
            <DialogHeader>
              <DialogTitle>Invite people</DialogTitle>
              <DialogDescription>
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
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={email.trim().length === 0} loading={invite.isPending}>
                Send invitation
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
