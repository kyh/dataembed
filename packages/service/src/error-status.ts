import { COMMON_ERROR_STATUS_MAP, DEFAULT_ERROR_STATUS, ORPCError } from "@orpc/server";
import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";

/**
 * oRPC's errors carry no status, so this one map serves the handlers, the OpenAPI document, the
 * routes that refuse outside a handler and the write log (5xx: our side). A leaf: it imports nothing
 * of the service.
 */
export const ERROR_STATUS_MAP = {
  ...COMMON_ERROR_STATUS_MAP,
  [PENDING_APPROVAL]: 403,
} as const satisfies Readonly<Record<string, number>>;

/** `instanceof ORPCError` types a code and data as `any`; this types them as what they are. */
export const isORPCError = (cause: unknown): cause is ORPCError<string, unknown> =>
  cause instanceof ORPCError;

const STATUS_BY_CODE = new Map<string, number>(Object.entries(ERROR_STATUS_MAP));

/** As a handler picks it: a code outside the map is oRPC's default; anything else, our fault. */
export const errorStatusOf = (cause: unknown) =>
  isORPCError(cause) ? (STATUS_BY_CODE.get(cause.code) ?? DEFAULT_ERROR_STATUS) : 500;

/**
 * A route's own refusal, in oRPC's error body so callers parse one shape whether a route or a
 * procedure refused: only a code the map has, so a misspelt one doesn't compile.
 */
export const orpcErrorResponse = (code: keyof typeof ERROR_STATUS_MAP, message: string) =>
  Response.json({ code, defined: false, message }, { status: ERROR_STATUS_MAP[code] });
