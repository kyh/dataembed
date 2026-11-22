import type { EmailDelivery } from "@repo/contract/email-delivery";
import type { InvitedRole } from "@repo/contract/invitation/invitation-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";

export const ROLE_LABELS = {
  admin: "Admin",
  member: "Member",
  owner: "Owner",
  viewer: "Viewer",
} as const satisfies Record<MemberRole, string>;

/** What each role may do, as the role pickers explain it. */
export const ROLE_DESCRIPTIONS = {
  admin: "Also manages data sources, objects, plugins, AI settings and the team.",
  member: "Works with records and views.",
  owner: "Everything an admin does, plus deleting the workspace.",
  viewer: "Opens and reads everything and runs read-only SQL; changes no records or settings.",
} as const satisfies Record<MemberRole, string>;

/** What became of an invitation's email, and what to do about it. */
export const INVITATION_EMAIL_NOTES = {
  failed:
    "The email didn't go out: share the link yourself, or press Resend in Pending invitations.",
  logged: "No email in development: it's in the server's log.",
  off: "This deployment sends no email: share the link yourself.",
  sent: "We emailed it too: share the link if it doesn't arrive.",
} as const satisfies Record<EmailDelivery, string>;

/** The roles an invitation can grant, in the order the invite form offers them. */
export const INVITED_ROLES = [
  "member",
  "viewer",
  "admin",
] as const satisfies readonly InvitedRole[];
