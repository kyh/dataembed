import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MockLanguageModelV4 } from "ai/test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { makeContext, makeRecordStore, makeRun } from "../testing/context";
import { makeAttribute, makeObject } from "../testing/fixtures";
import { findRecordsJob } from "./job";

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};
const finishReason = { raw: "stop", unified: "stop" } as const;

const SEARCH_RESULTS = [
  { snippet: "Top 10 fintechs", title: "Top 10", url: "https://listicle.com/top-10" },
  { snippet: "Payments for banks", title: "Acme", url: "https://www.acme.com/" },
  { snippet: "Beta", title: "Beta", url: "https://beta.io" },
];

const PAGES = new Map([
  ["https://acme.com/", "Acme builds payment rails for banks. 1,200 employees. Seed stage."],
  ["https://listicle.com/top-10", "The top 10 fintech startups of the year: Acme, Beta, ..."],
]);

/** Answers JSON for planning and extraction, and search-tool results when tools are offered. */
const workspaceModel = () =>
  new MockLanguageModelV4({
    doGenerate: (options) => {
      if (options.tools && options.tools.length > 0) {
        return Promise.resolve({
          content: [
            {
              input: "{}",
              providerExecuted: true,
              toolCallId: "c1",
              toolName: "web_search",
              type: "tool-call",
            },
            {
              providerExecuted: true,
              result: { id: "s1", results: SEARCH_RESULTS },
              toolCallId: "c1",
              toolName: "web_search",
              type: "tool-result",
            },
          ],
          finishReason,
          usage,
          warnings: [],
        });
      }
      const prompt = JSON.stringify(options.prompt);
      let answer: JsonValue = {
        isMatch: true,
        name: "Acme",
        values: { employees: 1200, stage: "seed" },
      };
      if (prompt.includes("You plan web searches")) {
        answer = {
          fields: ["employees", "stage", "not_a_field"],
          queries: ["fintech startups", "Fintech  startups", "payments companies"],
        };
      } else if (prompt.includes("listicle.com")) {
        answer = { isMatch: false, name: null, values: { employees: null, stage: null } };
      }
      return Promise.resolve({
        content: [{ text: JSON.stringify(answer), type: "text" }],
        finishReason,
        usage,
        warnings: [],
      });
    },
    provider: "gateway",
  });

const candidate = (url: string) => ({
  key: url,
  providers: ["exa"],
  score: 1,
  snippet: null,
  title: null,
  url,
});
const abortedSignal = () => {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
};
/** Not cancelled when the step starts; cancelled by the time it checks again. */
const cancelledMidStep = () => {
  let checks = 0;
  return () => {
    checks += 1;
    return checks > 1;
  };
};

describe("findRecordsJob", () => {
  it("plans, searches, skips stored and non-matching pages, and creates records", async () => {
    const name = makeAttribute({ label: "Name", position: 0, slug: "name" });
    const website = makeAttribute({ label: "Website", position: 1, slug: "website", type: "url" });
    const employees = makeAttribute({
      label: "Employees",
      position: 2,
      slug: "employees",
      type: "number",
    });
    const stage = makeAttribute({
      config: {
        options: [
          { color: "gray", label: "Seed", value: "seed" },
          { color: "blue", label: "Series A", value: "series_a" },
        ],
      },
      label: "Stage",
      position: 3,
      slug: "stage",
      type: "select",
    });
    const store = makeRecordStore([
      { cells: {}, id: "existing", values: { [name.id]: "Beta", [website.id]: "beta.io" } },
    ]);
    const model = workspaceModel();
    const ctx = makeContext({
      ai: { model: () => Promise.resolve(model), modelId: () => Promise.resolve("openai/gpt-5") },
      records: store.records,
      schema: { attributes: [name, website, employees, stage], object: makeObject() },
      web: {
        fetchPage: (url) => {
          const text = PAGES.get(url);
          return Promise.resolve(text ? { text, title: null, url } : null);
        },
      },
    });
    const { log, run } = makeRun();
    const input = { limit: 5, object: "object-1", query: "Fintech startups selling to banks" };

    let state: JsonValue = null;
    let result: JsonValue | undefined;
    for (let step = 0; step < 10 && result === undefined; step += 1) {
      const parsed = state === null ? null : findRecordsJob.state.parse(state);
      const outcome = await findRecordsJob.step({ ctx, input, run, state: parsed });
      // A copy, re-parsed next step, like the run engine's persisted state.
      state = structuredClone(outcome.state);
      result = outcome.done ? (outcome.result ?? null) : undefined;
    }

    assert.deepEqual(result, {
      cancelled: false,
      created: 1,
      failed: 0,
      recordIds: ["2"],
      skipped: 2,
    });
    assert.deepEqual(store.rows.at(-1)?.values, {
      [employees.id]: 1200,
      [name.id]: "Acme",
      [stage.id]: "seed",
      [website.id]: "https://acme.com/",
    });
    assert.ok(log.includes("info: Searching for: fintech startups · payments companies"));
    assert.ok(log.some((line) => line.includes("Skipped https://beta.io/: already in Companies")));
    assert.ok(log.some((line) => line.includes("not a page about one Company")));
  });

  it("fails clearly when no search provider is configured", async () => {
    const ctx = makeContext({
      schema: { attributes: [makeAttribute({ slug: "name" })], object: makeObject() },
    });
    const { run } = makeRun();
    const input = { limit: 5, object: "object-1", query: "anything" };
    const planned = await findRecordsJob.step({ ctx, input, run, state: null });
    await assert.rejects(
      findRecordsJob.step({ ctx, input, run, state: planned.state }),
      /Exa, Parallel or Firecrawl/u,
    );
  });

  describe("cancel and step time", () => {
    const schema = { attributes: [makeAttribute({ slug: "name" })], object: makeObject() };
    const input = { limit: 5, object: "object-1", query: "Fintech startups" };
    const queued = [candidate("https://a.example/"), candidate("https://b.example/")];
    const extractState = findRecordsJob.state.parse({
      candidates: queued,
      created: 0,
      failed: 0,
      fieldSlugs: null,
      phase: "extract",
      queries: ["fintech startups"],
      queryIndex: 1,
      recordIds: [],
      skipped: 0,
    });
    it("keeps the queue when the step's time runs out without a cancel", async () => {
      const ctx = makeContext({ schema, signal: abortedSignal() });
      const { run } = makeRun();
      const outcome = await findRecordsJob.step({ ctx, input, run, state: extractState });
      assert.equal(outcome.done, false);
      assert.equal(outcome.result, undefined);
      assert.deepEqual(outcome.state.candidates, queued);
      assert.equal(outcome.state.created, 0);
    });

    it("finishes as cancelled when a cancel stops the extraction", async () => {
      const ctx = makeContext({ schema, signal: abortedSignal() });
      const { log, run } = makeRun({ isCancelled: cancelledMidStep() });
      const outcome = await findRecordsJob.step({ ctx, input, run, state: extractState });
      assert.equal(outcome.done, true);
      assert.deepEqual(outcome.result, {
        cancelled: true,
        created: 0,
        failed: 0,
        recordIds: [],
        skipped: 0,
      });
      assert.deepEqual(outcome.state.candidates, queued);
      assert.ok(log.includes("info: Cancelled after creating 0 records."));
    });

    it("searches the same query again after the step's time ran out", async () => {
      const model = workspaceModel();
      const ctx = makeContext({
        ai: { model: () => Promise.resolve(model), modelId: () => Promise.resolve("openai/gpt-5") },
        schema,
        signal: abortedSignal(),
      });
      const { log, run } = makeRun();
      const state = findRecordsJob.state.parse({
        ...extractState,
        candidates: [],
        phase: "search",
        queryIndex: 0,
      });
      const outcome = await findRecordsJob.step({ ctx, input, run, state });
      assert.equal(outcome.done, false);
      assert.deepEqual(outcome.state, state);
      assert.deepEqual(log, []);
    });

    it("finishes a search step as cancelled when a cancel aborted it", async () => {
      const model = workspaceModel();
      const ctx = makeContext({
        ai: { model: () => Promise.resolve(model), modelId: () => Promise.resolve("openai/gpt-5") },
        schema,
        signal: abortedSignal(),
      });
      const { run } = makeRun({ isCancelled: cancelledMidStep() });
      const state = findRecordsJob.state.parse({ ...extractState, phase: "search", queryIndex: 0 });
      const outcome = await findRecordsJob.step({ ctx, input, run, state });
      assert.equal(outcome.done, true);
      assert.equal(findRecordsJob.state.parse(outcome.state).queryIndex, 0);
      assert.deepEqual(outcome.result, {
        cancelled: true,
        created: 0,
        failed: 0,
        recordIds: [],
        skipped: 0,
      });
    });

    it("finishes as cancelled before planning, without calling the model", async () => {
      let modelCalls = 0;
      const ctx = makeContext({
        ai: {
          model: () => {
            modelCalls += 1;
            return Promise.resolve(workspaceModel());
          },
          modelId: () => Promise.resolve("openai/gpt-5"),
        },
        schema,
      });
      const { run } = makeRun({ isCancelled: () => true });
      const outcome = await findRecordsJob.step({ ctx, input, run, state: null });
      assert.equal(outcome.done, true);
      assert.deepEqual(outcome.result, {
        cancelled: true,
        created: 0,
        failed: 0,
        recordIds: [],
        skipped: 0,
      });
      assert.equal(modelCalls, 0);
    });
  });
});
