import { MAX_HOOK_BODY_CHARS } from "@repo/contract/automation/automation-schema";
import { z } from "zod";

import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { countRateLimit, RATE_LIMITS } from "../rate-limit.ts";
import { hookAccepts, receiveHook } from "./automation-runs.ts";

const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

const secretOf = (request: Request) => {
  const header = BEARER.exec(request.headers.get("authorization") ?? "")?.groups?.token;

  return header ?? new URL(request.url).searchParams.get("secret");
};

const json = (status: number, body: Record<string, string>) => Response.json(body, { status });

const MAX_HOOK_BYTES = MAX_HOOK_BODY_CHARS;

const boundedText = async (request: Request, limit: number) => {
  if (request.body === null) {
    return { text: "", tooLong: false };
  }

  const decoder = new TextDecoder();
  let text = "";
  let read = 0;

  const body: AsyncIterable<Uint8Array> = request.body;

  for await (const value of body) {
    read += value.byteLength;

    if (read > limit) {
      return { text, tooLong: true };
    }

    text += decoder.decode(value, { stream: true });
  }

  return { text: text + decoder.decode(), tooLong: false };
};

/** A webhook call another service makes: 202 once its body waits for a run; any refusal reads as 404. */
export const serveAutomationHook = async (request: Request, automationId: string) => {
  if (!z.uuid().safeParse(automationId).success) {
    return json(404, { error: "No such webhook." });
  }

  const secret = secretOf(request);

  if (!(await hookAccepts(automationId, secret))) {
    return json(404, { error: "No such webhook." });
  }

  if (!(await countRateLimit(RATE_LIMITS.automationHook, { automation: automationId }))) {
    return json(429, { error: RATE_LIMITS.automationHook.message });
  }

  const body = await boundedText(request, MAX_HOOK_BYTES);

  if (body.tooLong) {
    return json(413, { error: `A webhook body is at most ${MAX_HOOK_BYTES} bytes.` });
  }

  const outcome = await receiveHook(deploymentAgentRuntime(), automationId, secret, body.text);

  switch (outcome) {
    case "accepted": {
      return json(202, { status: "queued" });
    }

    case "maker_left": {
      return json(409, {
        error: "This automation's maker is no longer a member of its workspace.",
      });
    }

    case "paused": {
      return json(409, { error: "This automation is paused." });
    }

    case "refused": {
      return json(404, { error: "No such webhook." });
    }

    default: {
      const exhaustive: never = outcome;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
