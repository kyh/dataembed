import { z } from "zod";

import type { InvitedRole, MemberRole } from "@repo/contract/workspace/workspace-schema";

export const ROLE_LABELS = {
  admin: "Admin",
  member: "Member",
  owner: "Owner",
} as const satisfies Record<MemberRole, string>;

/** What each role may do, as the role pickers explain it. */
export const ROLE_DESCRIPTIONS = {
  admin: "Also manages data sources, objects, plugins, AI settings and the team.",
  member: "Works with records and views.",
  owner: "Everything an admin does, plus deleting the workspace.",
} as const satisfies Record<MemberRole, string>;

/** "an admin", "a member": the role in a sentence. */
export const roleInSentence = (role: MemberRole): string =>
  role === "member" ? "a member" : `an ${role}`;

/** The roles an invitation can grant, in the order the invite form offers them. */
export const INVITED_ROLES = ["member", "admin"] as const satisfies readonly InvitedRole[];

/** Parses a role picker's value as a role an invitation can grant. */
export const invitedRoleSchema = z.enum(INVITED_ROLES);

/** The page that shows and accepts an invitation (the same link its email carries). */
export const invitationLink = (origin: string, invitationId: string): string =>
  `${origin}/invite/${encodeURIComponent(invitationId)}`;
