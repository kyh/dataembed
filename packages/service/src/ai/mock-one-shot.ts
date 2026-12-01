import type { OneShotAiFeature } from "@repo/contract/ai/ai-schema";
import { mockModel } from "eve/evals";
import { z } from "zod";

import type { OneShotRuntime } from "./one-shot.ts";
import { FILTER_SECTIONS, sectionIn } from "./prompt-sections.ts";

const mockSketchSchema = z.array(z.object({ operators: z.array(z.string()), slug: z.string() }));

const jsonOf = (text: string) => {
  try {
    const parsed: unknown = JSON.parse(text);

    return parsed;
  } catch {
    return null;
  }
};

const mockFilterReply = (prompt: string) => {
  const fields = mockSketchSchema
    .catch([])
    .parse(jsonOf(sectionIn(prompt, FILTER_SECTIONS.fields) ?? "[]"));

  const request = sectionIn(prompt, FILTER_SECTIONS.request) ?? "";
  const field = fields.find((candidate) => candidate.operators.includes("iLike"));

  return JSON.stringify(
    field === undefined
      ? { conditions: [], join: "and", sorts: [], unanswerable: "No text field to search." }
      : {
          conditions: [{ field: field.slug, operator: "iLike", value: request }],
          join: "and",
          sorts: [],
        },
  );
};

const MOCK_COMPLETION = "1 AS answer";

const firstLine = (text: string) => text.split("\n", 1).at(0) ?? "";

const mockOneShotReply = (feature: OneShotAiFeature, prompt: string) => {
  switch (feature) {
    case "sql_complete": {
      return MOCK_COMPLETION;
    }

    case "sql_edit": {
      const sql = sectionIn(prompt, "sql") ?? "SELECT 1";

      return `-- ${firstLine(sectionIn(prompt, "request") ?? "")}\n${sql}`;
    }

    case "sql_fix": {
      return `-- ${firstLine(sectionIn(prompt, "error") ?? "")}\n${sectionIn(prompt, "statement") ?? ""}`;
    }

    case "filter": {
      return mockFilterReply(prompt);
    }

    default: {
      const exhaustive: never = feature;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const MOCK_MODEL_ID = "eve-mock/one-shot";

const mockListing = [
  {
    contextWindowTokens: 1_000_000,
    id: MOCK_MODEL_ID,
    name: "Mock",
    pricing: { input: 1, output: 5 },
    searches: false,
  },
];

/**
 * One-shot calls on `next dev` with `AGENT_MOCK_MODEL`, answered by eve's mock model at a nominal
 * price so the usage panel counts them: a completion, the request noted above the SQL for an edit,
 * the error above the statement for a fix, and a filter matching the request's words in the first
 * text field the sketch lists.
 */
export const mockOneShotRuntime: OneShotRuntime = {
  catalog: async () => await Promise.resolve(mockListing),
  model: (_id, feature) =>
    mockModel({
      modelId: MOCK_MODEL_ID,
      respond: ({ lastUserMessage }) => mockOneShotReply(feature, lastUserMessage ?? ""),
    }),
};
