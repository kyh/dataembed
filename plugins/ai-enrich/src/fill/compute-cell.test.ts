import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MockLanguageModelV4 } from "ai/test";

import type { JsonObject, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import { aiConfigSchema } from "../config";
import { makeContext } from "../testing/context";
import { makeAiAttribute, makeAttribute } from "../testing/fixtures";
import type { FillScope } from "./compute-cell";
import { computeCell } from "./compute-cell";

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};

const object: CrmObject = {
  approxRows: 1,
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  color: null,
  dataSourceId: "source-1",
  description: null,
  icon: "building",
  id: "object-1",
  labelAttributeId: "attr-name",
  labelPlural: "Companies",
  labelSingular: "Company",
  origin: "managed",
  position: 0,
  primaryKey: ["id"],
  slug: "companies",
  sourceSchema: "ws_1",
  sourceTable: "companies",
};

const name = makeAttribute({ label: "Name", slug: "name" });
const website = makeAttribute({ label: "Website", slug: "website", type: "url" });
const verdictPlugin = {
  grounding: "web",
  outputType: "verdict",
  prompt: "Does {{name}} sell to banks?",
};
const sellsToBanks = makeAiAttribute("sells_to_banks", verdictPlugin);
const record: RecordRow = {
  cells: {},
  id: "42",
  values: { [name.id]: "Acme", [website.id]: "acme.com" },
};

/** A model answering every call with `answer` as JSON, recording the prompts it saw. */
const answeringModel = (answer: JsonObject, prompts: string[]) =>
  new MockLanguageModelV4({
    doGenerate: (options) => {
      prompts.push(JSON.stringify(options.prompt));
      return Promise.resolve({
        content: [{ text: JSON.stringify(answer), type: "text" }],
        finishReason: { raw: "stop", unified: "stop" },
        usage,
        warnings: [],
      });
    },
  });

const scopeWith = (model: MockLanguageModelV4, ctx = makeContext()): FillScope => ({
  attributes: [name, website, sellsToBanks],
  ctx,
  model,
  modelId: "anthropic/claude-sonnet-4.5",
  object,
});

describe("computeCell", () => {
  it("renders the prompt, reads the website and records provenance", async () => {
    const prompts: string[] = [];
    const fetched: string[] = [];
    const ctx = makeContext({
      web: {
        fetchPage: (url) => {
          fetched.push(url);
          return Promise.resolve({ text: "Acme serves the largest banks.", title: "Acme", url });
        },
      },
    });
    const model = answeringModel(
      {
        evidence: "Acme serves the largest banks.",
        reasoning: "The site says so.",
        value: "match",
      },
      prompts,
    );
    const write = await computeCell(scopeWith(model, ctx), {
      attribute: sellsToBanks,
      config: aiConfigSchema.parse(verdictPlugin),
      record,
    });

    assert.deepEqual(fetched, ["https://acme.com/"]);
    assert.match(prompts[0] ?? "", /Does Acme sell to banks\?/u);
    assert.match(prompts[0] ?? "", /Acme serves the largest banks/u);
    assert.deepEqual(write, {
      attributeId: sellsToBanks.id,
      error: null,
      provenance: {
        actor: { id: "user-1", name: "Ada", type: "user" },
        evidence: "Acme serves the largest banks.",
        model: "anthropic/claude-sonnet-4.5",
        reasoning: "The site says so.",
        sources: [{ title: "Acme", url: "https://acme.com/" }],
      },
      recordId: "42",
      status: "done",
      value: "match",
    });
  });

  it("marks the cell failed and keeps the old value when the model call fails", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: () => Promise.reject(new Error("Rate limited")),
    });
    const write = await computeCell(scopeWith(model), {
      attribute: sellsToBanks,
      config: aiConfigSchema.parse({ ...verdictPlugin, grounding: "none" }),
      record,
    });
    assert.equal(write.status, "failed");
    assert.match(write.error ?? "", /Rate limited/u);
    assert.equal("value" in write, false);
  });

  it("explains answers that don't fit the output type", async () => {
    const model = answeringModel({ evidence: null, reasoning: "Unsure", value: "maybe" }, []);
    const write = await computeCell(scopeWith(model), {
      attribute: sellsToBanks,
      config: aiConfigSchema.parse({ ...verdictPlugin, grounding: "none" }),
      record,
    });
    assert.equal(write.status, "failed");
    assert.match(write.error ?? "", /didn't fit the verdict format/u);
  });
});
