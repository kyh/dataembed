import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import { COMMON_ERROR_STATUS_MAP } from "@orpc/server";

/**
 * oRPC's errors carry no status, so this one map serves the handlers, the OpenAPI document and the
 * write log (5xx: our side). A leaf: it imports nothing of the service.
 */
export const ERROR_STATUS_MAP = {
  ...COMMON_ERROR_STATUS_MAP,
  [PENDING_APPROVAL]: 403,
} as const satisfies Readonly<Record<string, number>>;
