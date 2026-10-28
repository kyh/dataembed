import { roleReaches } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

/**
 * Whether a role may manage the workspace: connect data sources, change AI and plugin settings,
 * manage API keys, delete objects and fields. The server enforces the same rule (each procedure's
 * declared access); the UI uses it to offer only what the person may do.
 */
export const isAdminRole = (role: MemberRole): boolean => roleReaches(role, "admin");
