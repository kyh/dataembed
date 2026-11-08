import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import { COMMON_ERROR_STATUS_MAP } from "@orpc/server";

/**
 * The HTTP status of each error code: oRPC's common codes, and a call held for a person's
 * approval (refused until then). oRPC's errors carry no status, so this one map is the handlers'
 * `errorStatusMap`, the OpenAPI document's, and what the record writes' log reads to tell a
 * failure on our side (5xx) from a refusal. A leaf module: it imports nothing of the service.
 */
export const ERROR_STATUS_MAP = {
  ...COMMON_ERROR_STATUS_MAP,
  [PENDING_APPROVAL]: 403,
} as const satisfies Readonly<Record<string, number>>;
