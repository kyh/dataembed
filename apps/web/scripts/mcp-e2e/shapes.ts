/**
 * Answers more than one leg reads, the same over oRPC and MCP: only the fields the e2e checks
 * (zod drops the rest).
 */
import { z } from "zod";

export const workspaceOf = z.object({ workspace: z.object({ id: z.string(), name: z.string() }) });

/** A workspace the person is in, as `workspace.create` and `acceptInvitation` answer. */
export const membershipOf = z.object({
  workspace: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
});

export const membersOf = z.object({ members: z.array(z.object({ email: z.string() })) });

/** An object's views, as `objects_get` lists them, in their order. */
export const listedViewsOf = z.object({
  views: z.array(
    z.object({ id: z.string(), name: z.string(), typeState: z.string().optional() }).loose(),
  ),
});

/** A new API key and its token, shown once. */
export const keyTokenOf = z.object({
  apiKey: z.object({ id: z.string() }),
  token: z.string().startsWith("de_"),
});
