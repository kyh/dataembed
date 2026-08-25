import type { NextRequest } from "next/server";
import { appRouter, createORPCContext } from "@repo/api";
import { onError, ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { SimpleCsrfProtectionHandlerPlugin } from "@orpc/server/plugins";

// No CORS headers: the web app is the only client, and it reaches this route
// same-origin. SimpleCsrfProtection requires an `x-csrf-token` header, which
// the paired link plugin sends and an HTML form cannot set — and a cross-origin
// fetch that tries to set it needs a preflight this route never answers. Auth
// cookies here are SameSite=Lax and anonymous mutations are gated by an
// unguessable session UUID, so the plugin is parity with the client plus
// defence-in-depth rather than the sole barrier. Adding permissive CORS
// headers would still undo it.

/**
 * Codes this app throws as normal control flow, not incidents: UNAUTHORIZED /
 * FORBIDDEN (protectedProcedure and row access), NOT_FOUND and BAD_REQUEST
 * (session lookups, input validation), CONFLICT (a run already holds the
 * lease), TOO_MANY_REQUESTS (the anonymous create cap), and the transport
 * rejections (header-less CSRF probes, GETs on POST-only procedures). The UI
 * renders the app codes, so logging them only buries the errors that matter.
 */
const EXPECTED_ERROR_CODES = new Set([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "CONFLICT",
  "TOO_MANY_REQUESTS",
  "CSRF_TOKEN_MISMATCH",
  "METHOD_NOT_SUPPORTED",
]);

const handler = new RPCHandler(appRouter, {
  plugins: [new SimpleCsrfProtectionHandlerPlugin()],
  interceptors: [
    onError((error) => {
      if (error instanceof ORPCError && EXPECTED_ERROR_CODES.has(error.code)) return;
      console.error(">>> oRPC Error", error);
    }),
  ],
});

const handleRequest = async (req: NextRequest) => {
  const { response } = await handler.handle(req, {
    prefix: "/api/orpc",
    context: await createORPCContext({ headers: req.headers }),
  });

  return response ?? new Response("Not found", { status: 404 });
};

export { handleRequest as GET, handleRequest as POST };
