import type { OneShotAiFeature } from "@repo/contract/ai/ai-schema";
import { mockModel } from "eve/evals";

import { AGENT_MODEL } from "../ai/models.ts";
import type { OneShotRuntime } from "../ai/one-shot.ts";
import { quickModel } from "../ai/one-shot.ts";

const USD_PER_MILLION_TOKENS = { input: 3, output: 15 } as const;

const TOKENS_OF_EVERY_CALL = { inputTokens: 10_000, outputTokens: 1000 } as const;

/** What every test call costs. */
export const TEST_CALL_CENTS = 4.5;

/** A model the listing serves besides the defaults, for a workspace to choose. */
export const CHOSEN_TEST_MODEL = "openai/gpt-5.5";

/** The models a test call may run on, all at one price. */
export const TEST_CATALOG = async () =>
  await Promise.resolve(
    [AGENT_MODEL, quickModel().id, CHOSEN_TEST_MODEL].map((id) => ({
      contextWindowTokens: 1_000_000,
      id,
      name: id,
      pricing: USD_PER_MILLION_TOKENS,
      searches: true,
    })),
  );

interface OneShotAsk {
  feature: OneShotAiFeature;
  instructions: string;
  modelId: string;
  prompt: string;
}

type Responder = (ask: OneShotAsk) => string;

const SILENT: Responder = () => "";

/**
 * One-shot calls answered by eve's deterministic mock model, priced by a listing of the models it
 * runs as: each call keeps what it was asked in `asked` and answers what `respond` says.
 */
export const oneShotModels = () => {
  const asked: OneShotAsk[] = [];
  let responder = SILENT;

  const runtime: OneShotRuntime = {
    catalog: TEST_CATALOG,
    model: (modelId, feature) =>
      mockModel({
        modelId,
        provider: "gateway",
        respond: ({ lastUserMessage, messages }) => {
          const ask = {
            feature,
            instructions: messages.find((message) => message.role === "system")?.text ?? "",
            modelId,
            prompt: lastUserMessage ?? "",
          };

          asked.push(ask);

          return { text: responder(ask), usage: TOKENS_OF_EVERY_CALL };
        },
      }),
  };

  return {
    asked,
    respond: (next: Responder) => {
      responder = next;
    },
    runtime,
  };
};
