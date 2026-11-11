"use client";

import { useMutation } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/components/sonner";

import type { MemberRole, WorkspaceMember } from "@repo/contract/workspace/workspace-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { memberRoleSchema, roleInSentence } from "@repo/contract/workspace/workspace-schema";
import { orpc } from "@/orpc/client";

import { ROLE_LABELS } from "./team-labels";
import { focusHeadingOnRefusal } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/**
 * A member's role as a picker, shown only where the server would take a change. It offers the
 * roles the members read says the viewer may give them, theirs included. While saving it shows
 * the chosen role.
 */
export const RoleSelect = ({
  headingRef,
  member,
  roles,
}: {
  /** The members heading, where focus goes if a refusal takes this picker away. */
  headingRef: HeadingRef;
  member: WorkspaceMember;
  roles: readonly MemberRole[];
}) => {
  const workspace = useWorkspaceSlug();
  const update = useMutation(
    orpc.workspace.updateMemberRole.mutationOptions({
      onSettled: (_answer, error) => focusHeadingOnRefusal(headingRef, error),
    }),
  );
  const shown = update.isPending ? (update.variables?.role ?? member.role) : member.role;

  const change = (role: MemberRole) => {
    if (role === member.role) {
      return;
    }
    update.mutate(
      { email: member.email, role, workspace },
      {
        onSuccess: () => toast.success(`${member.name} is now ${roleInSentence(role)}`),
      },
    );
  };

  return (
    <Select
      value={shown}
      disabled={update.isPending}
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
        {roles.map((role) => (
          <SelectItem key={role} value={role}>
            {ROLE_LABELS[role]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
