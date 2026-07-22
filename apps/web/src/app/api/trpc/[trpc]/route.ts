import type { NextRequest } from "next/server";
import { appRouter, createTRPCContext } from "@repo/api";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

/**
 * Codes this app throws as normal control flow, not incidents: UNAUTHORIZED /
 * FORBIDDEN (protectedProcedure and the CSRF guard), NOT_FOUND and BAD_REQUEST
 * (session lookups, input validation), CONFLICT (a run already holds the lease)
 * and TOO_MANY_REQUESTS (the anonymous create cap). The UI renders all of them,
 * so logging them only buries the errors that matter.
 */
const EXPECTED_ERROR_CODES = new Set([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "CONFLICT",
  "TOO_MANY_REQUESTS",
]);

const handler = (req: NextRequest) =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    router: appRouter,
    req,
    createContext: () => createTRPCContext({ headers: req.headers }),
    onError: ({ error, path }) => {
      if (EXPECTED_ERROR_CODES.has(error.code)) return;
      console.error(`>>> tRPC Error on '${path}'`, error);
    },
  });

export { handler as GET, handler as POST };
