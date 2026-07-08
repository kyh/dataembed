/**
 * Gateway model IDs used by the webset pipeline. Plain string IDs route
 * through the Vercel AI Gateway (AI_GATEWAY_API_KEY). Each is overridable
 * via env so self-hosters can swap providers without code changes.
 * (The agent model lives inline in apps/web/agent/agent.ts for eve bundling.)
 */
export const SEARCH_VERIFICATION_MODEL =
  process.env.SEARCH_VERIFICATION_MODEL ?? "openai/gpt-5.4-mini";

export const SEARCH_QUERY_MODEL = process.env.SEARCH_QUERY_MODEL ?? "perplexity/sonar";
