import { z } from "zod";

import { env } from "../env";

export const AGENT_UNAVAILABLE_MESSAGE =
  "AI isn't available on this deployment yet: whoever runs dataembed connects it to the Vercel AI Gateway.";

/** A production server ignores `AGENT_MOCK_MODEL`, so no deployment answers with it. */
export const agentMockModelOn = () =>
  process.env.NODE_ENV === "development" && env.AGENT_MOCK_MODEL;

/** On Vercel the gateway takes the deployment's OIDC token; anywhere else, its key. */
export const gatewayReachable = () =>
  env.AI_GATEWAY_API_KEY !== undefined || process.env.VERCEL === "1";

export const agentUnavailableReason = () =>
  gatewayReachable() || agentMockModelOn() ? null : AGENT_UNAVAILABLE_MESSAGE;

/** How the mock model answers: what it was told, or a command's output, after this. */
export const MOCK_MODEL_REPLY = "You said: ";

/** Opens an Ask AI filter's message, so the mock model knows a filter is asked of it. */
export const FILTER_REQUEST_PREFIX = "Ask AI filter.";

const mockSketchSchema = z.array(z.object({ operators: z.array(z.string()), slug: z.string() }));

const REQUEST_LINE = /^The person asks for: (?<request>".*")$/mu;

const jsonOf = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * The mock model's answer to a filter request: the request's words in the first text field it
 * lists, so a run on the mock shows a filter that came from the request.
 */
export const mockFilterReply = (message: string) => {
  const sketch = message.split("\n\n").at(2) ?? "[]";
  const fields = mockSketchSchema.catch([]).parse(jsonOf(sketch));
  const requested = REQUEST_LINE.exec(message)?.groups?.request ?? "null";
  const request = z.string().catch("").parse(jsonOf(requested));
  const field = fields.find((candidate) => candidate.operators.includes("iLike"));

  return JSON.stringify(
    field === undefined
      ? { conditions: [], join: "and", sorts: [], unanswerable: "No text field to search." }
      : {
          conditions: [{ attributeId: field.slug, operator: "iLike", value: request }],
          join: "and",
          sorts: [],
        },
  );
};
