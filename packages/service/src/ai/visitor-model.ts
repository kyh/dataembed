import type { LanguageModelMiddleware } from "ai";
import { gateway, wrapLanguageModel } from "ai";

import { publicDemoWorkspaceId } from "../demo/public-demo-workspace.ts";
import { AGENT_MODEL, workspaceModel } from "./models.ts";

const VISITOR_CONTEXT_TOKENS = 100_000;
const VISITOR_OUTPUT_TOKENS = 8000;

/**
 * Bounds what one call for a visitor can cost, and drops the vendor's own tools: eve offers the
 * model's web search to every session, with no way to leave it out of one.
 */
export const visitorLimits: LanguageModelMiddleware = {
  transformParams: async ({ params }) =>
    await Promise.resolve({
      ...params,
      maxOutputTokens: Math.min(
        params.maxOutputTokens ?? VISITOR_OUTPUT_TOKENS,
        VISITOR_OUTPUT_TOKENS,
      ),
      tools: params.tools?.filter(({ type }) => type !== "provider"),
    }),
};

/** What a session of this workspace runs on: its admins' choice, or in the public demo our own, held to a visitor's limits. */
export const sessionModel = async (workspaceId: string) =>
  (await publicDemoWorkspaceId()) === workspaceId
    ? {
        model: wrapLanguageModel({ middleware: visitorLimits, model: gateway(AGENT_MODEL) }),
        modelContextWindowTokens: VISITOR_CONTEXT_TOKENS,
      }
    : await workspaceModel(workspaceId);
