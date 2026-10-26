"use client";

import { useRef, useState } from "react";
import type { RefObject } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { UserPlusIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { WorkspaceMember, WorkspaceMembers } from "@repo/contract/workspace/workspace-schema";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/react";

import { InviteDialog } from "./invite-dialog";
import { LeaveWorkspace } from "./leave-workspace";
import { LocalDate } from "./local-date";
import { PendingInvitations } from "./pending-invitations";
import { RoleSelect } from "./role-select";
import { ROLE_LABELS } from "./team-labels";
import { useFocusHeadingWhenControlsGo } from "./use-focus-heading-when-controls-go";
import { useRemoveMember } from "./use-team-mutations";

/** The members heading, where focus goes when the control that had it is gone. */
type HeadingRef = RefObject<HTMLHeadingElement | null>;

const RemoveButton = ({
  headingRef,
  member,
  organizationId,
  workspaceName,
}: {
  headingRef: HeadingRef;
  member: WorkspaceMember;
  organizationId: string;
  workspaceName: string;
}) => {
  const remove = useRemoveMember(organizationId);
  const confirmRemove = () =>
    alertDialog.open(`Remove ${member.name} from ${workspaceName}?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          try {
            await remove.mutateAsync(member);
            toast.success(`${member.name} removed`);
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Couldn't remove them.");
          }
        },
      },
      cancel: { label: "Cancel" },
      description:
        "They lose access at once, and API keys they made stop working. Records they changed keep their changes. You can invite them again later.",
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

const MemberRow = ({
  headingRef,
  manages,
  member,
  organizationId,
  team,
  workspaceName,
}: {
  headingRef: HeadingRef;
  /** The viewer is an owner or admin: roles show as pickers, and rows get actions. */
  manages: boolean;
  member: WorkspaceMember;
  organizationId: string;
  team: WorkspaceMembers;
  workspaceName: string;
}) => (
  <tr className="border-b last:border-0">
    <td className="py-3 pr-3 align-middle">
      <span className="font-medium">{member.name}</span>
      {member.isYou ? <span className="text-muted-foreground"> (you)</span> : null}
    </td>
    <td className="py-3 pr-3 align-middle break-all text-muted-foreground">{member.email}</td>
    <td className="py-3 pr-3 align-middle">
      {manages ? (
        <RoleSelect
          assignableRoles={team.assignableRoles}
          member={member}
          organizationId={organizationId}
        />
      ) : (
        ROLE_LABELS[member.role]
      )}
    </td>
    <td className="py-3 pr-3 align-middle whitespace-nowrap">
      <LocalDate value={member.joinedAt} />
    </td>
    {manages ? (
      <td className="py-3 text-right align-middle">
        {member.canRemove ? (
          <RemoveButton
            headingRef={headingRef}
            member={member}
            organizationId={organizationId}
            workspaceName={workspaceName}
          />
        ) : null}
      </td>
    ) : null}
  </tr>
);

const MembersTable = ({
  headingRef,
  organizationId,
  team,
  workspaceName,
}: {
  headingRef: HeadingRef;
  organizationId: string;
  team: WorkspaceMembers;
  workspaceName: string;
}) => {
  const manages = team.canInvite;
  return (
    <div className="relative min-w-0 overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="pb-2 font-medium">
              Name
            </th>
            <th scope="col" className="pb-2 font-medium">
              Email
            </th>
            <th scope="col" className="pb-2 font-medium">
              Role
            </th>
            <th scope="col" className="pb-2 font-medium">
              Joined
            </th>
            {manages ? (
              <th scope="col" className="pb-2">
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {team.members.map((member) => (
            <MemberRow
              key={member.id}
              headingRef={headingRef}
              manages={manages}
              member={member}
              organizationId={organizationId}
              team={team}
              workspaceName={workspaceName}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
};

/**
 * The workspace's team. Everyone sees who is in it; owners and admins also change roles, remove
 * people, and invite (with the pending invitations); anyone but the last owner can leave.
 */
export const MembersView = ({ origin }: { origin: string }) => {
  const { workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions()).data;
  const team = useSuspenseQuery(orpc.workspace.members.queryOptions()).data;
  const [inviting, setInviting] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useFocusHeadingWhenControlsGo(headingRef, team.canInvite);

  return (
    <SettingsSection
      headingRef={headingRef}
      title="Members"
      description={`Everyone in ${workspace.name}. Owners and admins invite people and manage their roles.`}
      actions={
        team.canInvite ? (
          <Button type="button" size="sm" onClick={() => setInviting(true)}>
            <UserPlusIcon />
            Invite people
          </Button>
        ) : null
      }
    >
      <MembersTable
        headingRef={headingRef}
        organizationId={workspace.id}
        team={team}
        workspaceName={workspace.name}
      />
      {team.canInvite ? (
        <PendingInvitations organizationId={workspace.id} origin={origin} />
      ) : (
        <AdminOnlyNote>Only owners and admins can invite people or change roles.</AdminOnlyNote>
      )}
      <LeaveWorkspace
        canLeave={team.canLeave}
        organizationId={workspace.id}
        workspaceName={workspace.name}
      />
      {/*
        Mounted whatever the viewer's role: a refused invitation (they're no longer an admin)
        stays on screen with its reason until they close it, and focus then goes to the heading,
        since the Invite button is gone.
      */}
      <InviteDialog
        finalFocus={headingRef}
        open={inviting}
        onOpenChange={setInviting}
        organizationId={workspace.id}
        origin={origin}
        workspaceName={workspace.name}
      />
    </SettingsSection>
  );
};
