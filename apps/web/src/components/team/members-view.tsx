"use client";

import { useRef, useState } from "react";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { LockIcon, UserPlusIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { toast } from "@repo/ui/components/sonner";

import { mayCall } from "@repo/contract/procedure-access";
import type { WorkspaceMember, WorkspaceMembers } from "@repo/contract/workspace/workspace-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { SettingsTable } from "@/components/settings/settings-table";
import { orpc } from "@/orpc/client";

import { InviteDialog } from "./invite-dialog";
import { LeaveWorkspace } from "./leave-workspace";
import { LocalDate } from "./local-date";
import { PendingInvitations } from "./pending-invitations";
import { RoleSelect } from "./role-select";
import { ROLE_LABELS } from "./team-labels";
import {
  focusHeadingOnRefusal,
  useFocusHeadingWhenControlsGo,
} from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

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
    orpc.workspace.removeMember.mutationOptions({
      onSettled: (_answer, error) => focusHeadingOnRefusal(headingRef, error),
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
        "They lose access at once, and API keys they made and apps they connected stop working. Records they changed keep their changes. You can invite them again later.",
      // Their row goes once removed, and so does this button if the viewer may no longer remove.
      finalFocus: headingRef,
    });
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      loading={remove.isPending}
      aria-label={`Remove ${member.name}`}
      onClick={confirmRemove}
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
  /** The viewer is an owner or admin: rows get actions, and a role they can't change says why. */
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
  team,
  workspaceName,
}: {
  headingRef: HeadingRef;
  team: WorkspaceMembers;
  workspaceName: string;
}) => {
  const manages = mayCall(["workspace", "invite"], team.viewerRole);
  return (
    <SettingsTable columns={manages ? [...MEMBER_COLUMNS, ACTIONS_COLUMN] : MEMBER_COLUMNS}>
      {team.members.map((member) => (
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
};

/**
 * The invite dialog mounts whatever the viewer's role: an invitation refused because they're no
 * longer an admin stays on screen with its reason until closed, then focus goes to the heading.
 */
export const MembersView = ({ origin }: { origin: string }) => {
  const slug = useWorkspaceSlug();
  const { workspace } = useSuspenseQuery(
    orpc.workspace.get.queryOptions({ input: { workspace: slug } }),
  ).data;
  const team = useSuspenseQuery(
    orpc.workspace.members.queryOptions({ input: { workspace: slug } }),
  ).data;
  const [inviting, setInviting] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const manages = mayCall(["workspace", "invite"], team.viewerRole);
  useFocusHeadingWhenControlsGo(headingRef, manages);

  return (
    <SettingsSection
      headingRef={headingRef}
      title="Members"
      description={`Everyone in ${workspace.name}. Owners and admins invite people and manage their roles.`}
      actions={
        manages ? (
          <Button type="button" size="sm" onClick={() => setInviting(true)}>
            <UserPlusIcon />
            Invite people
          </Button>
        ) : null
      }
    >
      <MembersTable headingRef={headingRef} team={team} workspaceName={workspace.name} />
      {manages ? (
        <PendingInvitations origin={origin} />
      ) : (
        <AdminOnlyNote>Only owners and admins can invite people or change roles.</AdminOnlyNote>
      )}
      <LeaveWorkspace leave={team.leave} workspaceName={workspace.name} />
      <InviteDialog
        finalFocus={headingRef}
        open={inviting}
        onOpenChange={setInviting}
        origin={origin}
        workspaceName={workspace.name}
      />
    </SettingsSection>
  );
};
