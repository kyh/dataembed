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

/** The roles an invitation can grant, in the order the invite form offers them. */
export const INVITED_ROLES = ["member", "admin"] as const satisfies readonly InvitedRole[];
