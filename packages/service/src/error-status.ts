import { RECORD_WRITE_ERROR_STATUS } from "@repo/contract/record/record-schema";
import { COMMON_ERROR_STATUS_MAP } from "@orpc/server";

/**
 * The HTTP status of each error code: oRPC's common codes, and the contract's own
 * (`OUTCOME_UNKNOWN` is a 502: the database's answer was lost). oRPC's errors carry no status, so
 * this one map is the handlers' `errorStatusMap`, the OpenAPI document's, and what the record
 * writes' log reads to tell a failure on our side (5xx) from a refusal. A leaf module: it imports
 * nothing of the service.
 */
export const ERROR_STATUS_MAP = {
  ...COMMON_ERROR_STATUS_MAP,
  ...RECORD_WRITE_ERROR_STATUS,
} satisfies Record<string, number>;
