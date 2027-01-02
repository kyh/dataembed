"use client";

import type { MemberRole, WorkspaceMember } from "@repo/contract/member/member-schema";
import { roleInSentence } from "@repo/contract/member/member-schema";
import { ItemSelect } from "@repo/ui/components/item-select";
import { toast } from "@repo/ui/lib/toast";
import { useMutation } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { ROLE_LABELS } from "#/components/workspace/role-labels.ts";
import { focusHeadingOnRefusal } from "#/hooks/use-focus-heading-when-controls-go.ts";
import type { HeadingRef } from "#/hooks/use-focus-heading-when-controls-go.ts";
import { orpc } from "#/orpc/client.ts";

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
    orpc.members.setRole.mutationOptions({
      onSettled: (_answer, error) => {
        focusHeadingOnRefusal(headingRef, error);
      },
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
        onSuccess: () => {
          toast.success(`${member.name} is now ${roleInSentence(role)}`);
        },
      },
    );
  };

  return (
    <ItemSelect
      size="sm"
      className="w-28"
      aria-label={`Role of ${member.name}`}
      disabled={update.isPending}
      items={roles.map((role) => ({ label: ROLE_LABELS[role], value: role }))}
      value={shown}
      onValueChange={change}
    />
  );
};
