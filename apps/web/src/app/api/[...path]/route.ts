import { orpcErrorResponse } from "@repo/service/error-status";

/**
 * Unmatched `/api/*` paths would otherwise fall through to the HTML 404 page;
 * API callers get the same JSON error body the procedures send.
 */
const notFound = () =>
  orpcErrorResponse("NOT_FOUND", "No API route at this path. The spec is at /openapi.json.");

export {
  notFound as DELETE,
  notFound as GET,
  notFound as PATCH,
  notFound as POST,
  notFound as PUT,
};
