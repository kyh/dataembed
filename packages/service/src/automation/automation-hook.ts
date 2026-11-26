import { ORPCError } from "@orpc/server";
import { MAX_HOOK_BODY_CHARS } from "@repo/contract/automation/automation-schema";
import { z } from "zod";

import { deploymentAgentRuntime } from "../agent/runtime";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { hookAccepts, receiveHook } from "./automation-runs";

const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

const secretOf = (request: Request) => {
  const header = BEARER.exec(request.headers.get("authorization") ?? "")?.groups?.token;

  return header ?? new URL(request.url).searchParams.get("secret");
};

const json = (status: number, body: Record<string, string>) => Response.json(body, { status });

const MAX_HOOK_BYTES = MAX_HOOK_BODY_CHARS;

const boundedText = async (request: Request, limit: number) => {
  const reader = request.body?.getReader();

  if (reader === undefined) {
    return { text: "", tooLong: false };
  }

  const decoder = new TextDecoder();
  let text = "";
  let read = 0;

  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a stream is read in order, one frame at a time
    const { done, value } = await reader.read();

    if (done) {
      return { text: text + decoder.decode(), tooLong: false };
    }

    read += value.byteLength;

    if (read > limit) {
      // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
      await reader.cancel();

      return { text, tooLong: true };
    }

    text += decoder.decode(value, { stream: true });
  }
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

  try {
    await takeRateLimit(RATE_LIMITS.automationHook, `automation:${automationId}`);
  } catch (error) {
    if (error instanceof ORPCError) {
      return json(429, { error: error.message });
    }

    throw error;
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
