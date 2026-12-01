"use client";

import type { WorkspaceMember } from "@repo/contract/member/member-schema";
import { mayCall } from "@repo/contract/procedure-access";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { LockIcon, UserPlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { LocalDate } from "#/components/app/local-date.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { SettingsTable } from "#/components/settings/settings-table.tsx";
import { ROLE_LABELS } from "#/components/workspace/role-labels.ts";
import {
  focusHeadingOnRefusal,
  useFocusHeadingWhenControlsGo,
} from "#/hooks/use-focus-heading-when-controls-go.ts";
import type { HeadingRef } from "#/hooks/use-focus-heading-when-controls-go.ts";
import { orpc } from "#/orpc/client.ts";

import { InviteDialog } from "./invite-dialog.tsx";
import { LeaveWorkspace } from "./leave-workspace.tsx";
import { PendingInvitations } from "./pending-invitations.tsx";
import { RoleSelect } from "./role-select.tsx";

const RemoveButton = ({
  headingRef,
  member,
  workspaceName,
}: {
  headingRef: HeadingRef;
  member: WorkspaceMember;
  workspaceName: string;
}) => {
  const workspace = useWorkspaceSlug();

  const remove = useMutation(
    orpc.members.remove.mutationOptions({
      onSettled: (_answer, error) => {
        focusHeadingOnRefusal(headingRef, error);
      },
    }),
  );

  const confirmRemove = () =>
    alertDialog.open(`Remove ${member.name} from ${workspaceName}?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          await remove.mutateAsync({ email: member.email, workspace });
          toast.success(`${member.name} removed`);
        },
        variant: "destructive",
      },
      description:
        "They lose access at once, API keys they made and apps they connected stop working, and their Just me changes and copilot threads are deleted. Records they changed keep their changes. You can invite them again later.",
      finalFocus: headingRef,
    });

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      loading={remove.isPending}
      aria-label={`Remove ${member.name}`}
      onClick={() => {
        confirmRemove();
      }}
    >
      Remove
    </Button>
  );
};

const MemberRole = ({
  headingRef,
  manages,
  member,
}: {
  headingRef: HeadingRef;
  manages: boolean;
  member: WorkspaceMember;
}) => {
  if (member.changeRole.allowed) {
    return <RoleSelect headingRef={headingRef} member={member} roles={member.changeRole.roles} />;
  }

  if (!manages) {
    return ROLE_LABELS[member.role];
  }

  return (
    <span className="inline-flex items-center gap-1">
      {ROLE_LABELS[member.role]}
      <Popover>
        <PopoverTrigger
          aria-label={`Why ${member.name}'s role can't be changed`}
          className="rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <LockIcon className="size-3" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="start">
          <p>{member.changeRole.reason}</p>
        </PopoverContent>
      </Popover>
    </span>
  );
};

const MemberRow = ({
  headingRef,
  manages,
  member,
  workspaceName,
}: {
  headingRef: HeadingRef;
  manages: boolean;
  member: WorkspaceMember;
  workspaceName: string;
}) => (
  <tr className="border-b last:border-0">
    <td className="py-3 pr-3 align-middle">
      <div className="max-w-[16rem] [overflow-wrap:anywhere]">
        <span className="font-medium">{member.name}</span>
        {member.isYou ? <span className="text-muted-foreground"> (you)</span> : null}
      </div>
    </td>
    <td className="py-3 pr-3 align-middle break-all text-muted-foreground">{member.email}</td>
    <td className="py-3 pr-3 align-middle">
      <MemberRole headingRef={headingRef} manages={manages} member={member} />
    </td>
    <td className="py-3 pr-3 align-middle whitespace-nowrap">
      <LocalDate value={member.joinedAt} />
    </td>
    {manages ? (
      <td className="py-3 text-right align-middle">
        {member.remove.allowed ? (
          <RemoveButton headingRef={headingRef} member={member} workspaceName={workspaceName} />
        ) : null}
      </td>
    ) : null}
  </tr>
);

const MEMBER_COLUMNS = [
  { label: "Name" },
  { label: "Email" },
  { label: "Role" },
  { label: "Joined" },
];

const ACTIONS_COLUMN = { label: "Actions", srOnly: true };

const MembersTable = ({
  headingRef,
  manages,
  members,
  workspaceName,
}: {
  headingRef: HeadingRef;
  manages: boolean;
  members: WorkspaceMember[];
  workspaceName: string;
}) => (
  <SettingsTable columns={manages ? [...MEMBER_COLUMNS, ACTIONS_COLUMN] : MEMBER_COLUMNS}>
    {members.map((member) => (
      <MemberRow
        key={member.id}
        headingRef={headingRef}
        manages={manages}
        member={member}
        workspaceName={workspaceName}
      />
    ))}
  </SettingsTable>
);

/**
 * The invite dialog mounts whatever the viewer's role: an invitation refused because they're no
 * longer an admin stays on screen with its reason until closed, then focus goes to the heading.
 */
export const MemberList = () => {
  const slug = useWorkspaceSlug();

  const { workspace } = useSuspenseQuery(
    orpc.workspaces.get.queryOptions({ input: { workspace: slug } }),
  ).data;

  const { leave, members, viewerRole } = useSuspenseQuery(
    orpc.members.list.queryOptions({ input: { workspace: slug } }),
  ).data;

  const [inviting, setInviting] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const manages = mayCall(["invitations", "create"], viewerRole);
  useFocusHeadingWhenControlsGo(headingRef, manages);

  return (
    <SettingsPage
      headingRef={headingRef}
      title="Members"
      description={`Everyone in ${workspace.name}. Owners and admins invite people and manage their roles.`}
      actions={
        manages ? (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setInviting(true);
            }}
          >
            <UserPlusIcon />
            Invite people
          </Button>
        ) : null
      }
    >
      <MembersTable
        headingRef={headingRef}
        manages={manages}
        members={members}
        workspaceName={workspace.name}
      />
      {manages ? (
        <PendingInvitations />
      ) : (
        <AdminOnlyNote>Only owners and admins can invite people or change roles.</AdminOnlyNote>
      )}
      <LeaveWorkspace leave={leave} workspaceName={workspace.name} />
      <InviteDialog
        finalFocus={headingRef}
        open={inviting}
        onOpenChange={setInviting}
        workspaceName={workspace.name}
      />
    </SettingsPage>
  );
};
