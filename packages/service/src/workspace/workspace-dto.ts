import type { MemberRole } from "@repo/contract/member/member-schema";

export const toWorkspace = (
  { id, name, slug }: { id: string; name: string; slug: string },
  role: MemberRole,
) => ({ id, name, role, slug });
