import { z } from "zod";

import { emailSchema } from "../email.ts";

export const MEMBER_ROLES = ["owner", "admin", "member", "viewer"] as const;
export const memberRoleSchema = z.enum(MEMBER_ROLES);

export type MemberRole = z.infer<typeof memberRoleSchema>;

/** Whoever has a workspace open: a member, by role, or a visitor, who belongs to none and only reads the public demo. */
export const openedAsSchema = z.enum([...MEMBER_ROLES, "visitor"]);

export type OpenedAs = z.infer<typeof openedAsSchema>;

export const roleInSentence = (role: MemberRole) =>
  role === "admin" || role === "owner" ? `an ${role}` : `a ${role}`;

const refusedSchema = z.object({ allowed: z.literal(false), reason: z.string() });

const permitSchema = z.discriminatedUnion("allowed", [
  z.object({ allowed: z.literal(true) }),
  refusedSchema,
]);

export type Permit = z.infer<typeof permitSchema>;

const roleChangeSchema = z.discriminatedUnion("allowed", [
  z.object({
    allowed: z.literal(true),
    roles: z.array(memberRoleSchema),
  }),
  refusedSchema,
]);

/** What the person the call acts for may do now: by their role, not the credential's scope. */
export const workspaceMemberSchema = z.object({
  changeRole: roleChangeSchema,
  email: z.string(),
  /** The membership id. */
  id: z.string(),
  isYou: z.boolean(),
  joinedAt: z.string(),
  name: z.string(),
  remove: permitSchema,
  role: memberRoleSchema,
  userId: z.string(),
});

export type WorkspaceMember = z.infer<typeof workspaceMemberSchema>;

export const workspaceMembersSchema = z.object({
  leave: permitSchema,
  /** Owners, then admins, members and viewers; by name within each. */
  members: z.array(workspaceMemberSchema),
  viewerRole: memberRoleSchema,
});

export type WorkspaceMembers = z.infer<typeof workspaceMembersSchema>;

export const memberRefInput = z.object({ email: emailSchema });

export const setMemberRoleInput = z.object({
  email: emailSchema.describe("The member's address"),
  role: memberRoleSchema.describe("Their new role"),
});

export type SetMemberRoleInput = z.infer<typeof setMemberRoleInput>;
