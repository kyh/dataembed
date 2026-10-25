import type { WorkspaceRole } from "@repo/contract/workspace/workspace-contract";

/**
 * Whether a role may manage the workspace: connect data sources, change AI and plugin settings,
 * manage API keys, delete objects and fields. The server enforces the same rule; the UI uses it to
 * offer only what the person may do.
 */
export const isAdminRole = (role: WorkspaceRole): boolean => role === "owner" || role === "admin";
