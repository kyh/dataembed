import { agentCatalog } from "@repo/contract/agent-catalog";
import { roleCeiling, scopeReaches } from "@repo/contract/access";

/** The tools every member's agent can get: the ones a member's scope reaches. */
export const MEMBER_TOOLS = agentCatalog()
  .filter(({ access }) => scopeReaches(roleCeiling("member"), access.scope))
  .map((tool) => tool.name);
