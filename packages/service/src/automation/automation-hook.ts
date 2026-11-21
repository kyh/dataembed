import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { deploymentAgentRuntime } from "../agent/runtime";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { receiveHook } from "./automation-runs";

const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

const secretOf = (request: Request) => {
  const header = BEARER.exec(request.headers.get("authorization") ?? "")?.groups?.token;

  return header ?? new URL(request.url).searchParams.get("secret");
};

const json = (status: number, body: Record<string, string>) => Response.json(body, { status });

/** A webhook call another service makes: 202 once its body waits for a run; any refusal reads as 404. */
export const serveAutomationHook = async (request: Request, automationId: string) => {
  if (!z.uuid().safeParse(automationId).success) {
    return json(404, { error: "No such webhook." });
  }

  try {
    await takeRateLimit(RATE_LIMITS.automationHook, `automation:${automationId}`);
  } catch (error) {
    if (error instanceof ORPCError) {
      return json(429, { error: error.message });
    }

    throw error;
  }

  const body = await request.text();

  const outcome = await receiveHook(
    deploymentAgentRuntime(),
    automationId,
    secretOf(request),
    body,
  );

  switch (outcome) {
    case "accepted": {
      return json(202, { status: "queued" });
    }

    case "paused": {
      return json(409, { error: "This automation is paused." });
    }

    case "refused": {
      return json(404, { error: "No such webhook." });
    }

    default: {
      throw outcome satisfies never;
    }
  }
};
