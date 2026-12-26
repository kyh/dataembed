import type { OpenedAs } from "@repo/contract/member/member-schema";

export const toWorkspace = <Role extends OpenedAs>(
  { id, name, slug }: { id: string; name: string; slug: string },
  role: Role,
) => ({ id, name, role, slug });
