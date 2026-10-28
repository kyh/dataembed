import { ORPCError } from "@orpc/client";

/**
 * The refusals that mean the viewer's standing changed under the page: they were signed out
 * (UNAUTHORIZED), their role or membership changed (FORBIDDEN), or the member or invitation acted
 * on is gone (NOT_FOUND). What the page offers them is then out of date.
 */
const STANDING_CODES: ReadonlySet<string> = new Set(["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"]);

/** True when a team change was refused because the viewer's standing changed under the page. */
export const isStandingRefusal = (error: Error): boolean =>
  error instanceof ORPCError && STANDING_CODES.has(error.code);

/**
 * A team or workspace change's `onError`: a refusal because the viewer's standing changed under
 * the page (`isStandingRefusal`) runs `refresh`, which re-reads what the page offers them, so
 * controls they no longer have go away instead of failing again. Not awaited: the caller's own
 * `onError` (its toast) runs first, while the control that failed is still on the page.
 */
export const refreshAfterRefusal =
  (refresh: () => Promise<void>) =>
  (refusal: Error): void => {
    if (isStandingRefusal(refusal)) {
      void refresh();
    }
  };
