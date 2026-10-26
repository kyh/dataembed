"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/components/sonner";

import type { MemberRole, WorkspaceMember } from "@repo/contract/workspace/workspace-schema";
import { MEMBER_ROLES, memberRoleSchema } from "@repo/contract/workspace/workspace-schema";
import { showError } from "@/lib/show-error";

import { ROLE_LABELS, roleInSentence } from "./team-labels";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";
import { useUpdateMemberRole } from "./use-team-mutations";

/**
 * A member's role as a picker, for owners and admins. Enabled only where the server would allow
 * the change (`canChangeRole`); it offers the roles the viewer may give, and always the member's
 * own, so the current value has an option. While saving it shows the chosen role.
 */
export const RoleSelect = ({
  assignableRoles,
  headingRef,
  member,
  organizationId,
}: {
  assignableRoles: MemberRole[];
  /** The members heading, where focus goes if a refusal takes this picker away. */
  headingRef: HeadingRef;
  member: WorkspaceMember;
  organizationId: string;
}) => {
  const update = useUpdateMemberRole(organizationId, headingRef);
  const shown = update.isPending ? (update.variables?.role ?? member.role) : member.role;
  const options = MEMBER_ROLES.filter(
    (role) => role === member.role || assignableRoles.includes(role),
  );

  const change = (role: MemberRole) => {
    if (role === member.role) {
      return;
    }
    update.mutate(
      { member, role },
      {
        onError: (error) => showError(error),
        onSuccess: () => toast.success(`${member.name} is now ${roleInSentence(role)}`),
      },
    );
  };

  return (
    <Select
      value={shown}
      disabled={!member.canChangeRole || update.isPending}
      onValueChange={(next) => {
        const role = memberRoleSchema.safeParse(next);
        if (role.success) {
          change(role.data);
        }
      }}
    >
      <SelectTrigger size="sm" className="w-28" aria-label={`Role of ${member.name}`}>
        <SelectValue>{ROLE_LABELS[shown]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((role) => (
          <SelectItem key={role} value={role}>
            {ROLE_LABELS[role]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
