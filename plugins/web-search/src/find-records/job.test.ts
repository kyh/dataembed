import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginContext, RunHandle } from "@repo/plugin-sdk/server";

import { makeContext, makeRecordStore, makeRun } from "../testing/context";
import { makeAttribute, makeObject } from "../testing/fixtures";
import { processCandidate } from "./extract";
import type { FindRecordsJobInput } from "./job";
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
/** A saved run state: an extraction queue (of `candidates`) unless `overrides` say otherwise. */
const savedState = (overrides: Partial<z.input<typeof findRecordsJob.state>> = {}) =>
  findRecordsJob.state.parse({
    candidates: [],
    created: 0,
    failed: 0,
    fieldSlugs: null,
    interruptions: {},
    phase: "extract",
    providerFailures: [],
    providerSuccesses: 1,
    queries: ["q"],
    queryIndex: 1,
    recordIds: [],
    skipped: 0,
    stalls: 0,
    ...overrides,
  });
const abortedSignal = () => {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
};
/**
 * Steps the job like the run engine: every step gets its own signal (`context` receives the
 * step's controller, to abort it when the step's time "runs out"), and the state is persisted —
 * copied and re-parsed — between steps.
 */
const stepToEnd = async (options: {
  context: (step: AbortController) => PluginContext;
  input: FindRecordsJobInput;
  run: RunHandle;
  state?: JsonValue;
}) => {
  let state: JsonValue = options.state ?? null;
  for (let steps = 1; steps <= 20; steps += 1) {
    const ctx = options.context(new AbortController());
    const parsed = state === null ? null : findRecordsJob.state.parse(state);
    const outcome = await findRecordsJob.step({
      ctx,
      input: options.input,
      run: options.run,
      state: parsed,
    });
    state = structuredClone(outcome.state);
    if (outcome.done) {
      return { outcome, steps };
    }
  }
  throw new Error("The run never finished.");
};

/** Runs `work` with `fetch` (which the search providers call) replaced by `fake`. */
const withFetch = async <T>(fake: typeof fetch, work: () => Promise<T>): Promise<T> => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    return await work();
  } finally {
    globalThis.fetch = realFetch;
  }
};

const exaOnly = { get: (key: string) => Promise.resolve(key === "exaApiKey" ? "exa-key" : null) };
const exaAndParallel = {
  get: (key: string) =>
    Promise.resolve(key === "exaApiKey" || key === "parallelApiKey" ? `${key}-value` : null),
};

const LEAKY_TEXT =
  "Incorrect API key provided: sk-proj-****WXYZ. You can find your API key at https://platform.openai.com/account/api-keys.";

/** A model whose provider rejects the key, with an error message that echoes part of it. */
const rejectingModel = () =>
  new MockLanguageModelV4({
    doGenerate: () =>
      Promise.reject(
        new APICallError({
          isRetryable: false,
          message: LEAKY_TEXT,
          requestBodyValues: {},
          statusCode: 401,
          url: "https://api.openai.com/v1/responses",
        }),
      ),
  });

/** Rejects the way `fetch` and model calls do, once `signal` aborts. */
const abortRejection = async (signal: AbortSignal): Promise<never> => {
  await once(signal, "abort");
  throw new DOMException("This operation was aborted", "AbortError");
};

/** Exa rejects with 429; Parallel answers with no results. */
const exaRateLimited: typeof fetch = (url) =>
  Promise.resolve(
    String(url).includes("exa.ai")
      ? new Response("rate limited", { status: 429 })
      : Response.json({ results: [] }),
  );

const loadedPage = (url: string) => Promise.resolve({ text: "About us", title: null, url });

/**
 * Extracts "Acme" from a.example and "Beta" from anything else; the call for `slowUrl` only ends
 * when its signal aborts (the step's time ran out mid-call).
 */
const extractingModel = (slowUrl: string | null) =>
  new MockLanguageModelV4({
    doGenerate: (options) => {
      const prompt = JSON.stringify(options.prompt);
      if (slowUrl && options.abortSignal && prompt.includes(slowUrl)) {
        return abortRejection(options.abortSignal);
      }
      const name = prompt.includes("a.example") ? "Acme" : "Beta";
      return Promise.resolve({
        content: [{ text: JSON.stringify({ isMatch: true, name, values: {} }), type: "text" }],
        finishReason,
        usage,
        warnings: [],
      });
    },
  });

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

  it("fails, without a retry, when no search provider is left", async () => {
    const ctx = makeContext({
      schema: { attributes: [makeAttribute({ slug: "name" })], object: makeObject() },
    });
    const { run } = makeRun();
    const input = { limit: 5, object: "object-1", query: "anything" };
    const planned = await findRecordsJob.step({ ctx, input, run, state: null });
    const searched = await findRecordsJob.step({ ctx, input, run, state: planned.state });
    assert.match(searched.failure ?? "", /Exa, Parallel or Firecrawl/u);
  });

  it("fails, without a retry, once the object is gone or stops accepting records", async () => {
    const { run } = makeRun();
    const input = { limit: 5, object: "object-1", query: "anything" };
    const gone = await findRecordsJob.step({ ctx: makeContext(), input, run, state: null });
    assert.equal(gone.failure, "The object no longer exists.");
    const closed = makeContext({
      schema: { attributes: [], object: makeObject({ canInsert: false }) },
    });
    const refused = await findRecordsJob.step({ ctx: closed, input, run, state: savedState() });
    assert.equal(refused.failure, "Companies doesn't accept new records.");
  });

  it("names records from the search result's title without a model, fetching no page", async () => {
    const name = makeAttribute({ slug: "name" });
    const store = makeRecordStore();
    let fetches = 0;
    const outcome = await processCandidate({
      candidate: { ...candidate("https://acme.example/"), title: "Acme — Payments for banks" },
      ctx: makeContext({
        records: store.records,
        web: {
          fetchPage: () => {
            fetches += 1;
            return Promise.resolve(null);
          },
        },
      }),
      target: {
        fields: [],
        labelAttribute: name,
        model: null,
        object: makeObject(),
        query: "q",
        urlAttribute: null,
      },
    });
    assert.deepEqual(outcome, { kind: "created", label: "Acme", recordId: "1" });
    assert.equal(fetches, 0);
  });

  describe("cancel and step time", () => {
    const schema = { attributes: [makeAttribute({ slug: "name" })], object: makeObject() };
    const input = { limit: 5, object: "object-1", query: "Fintech startups" };
    const queued = [candidate("https://a.example/"), candidate("https://b.example/")];
    const extractState = savedState({ candidates: queued, queries: ["fintech startups"] });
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
      // Same query, one stall counted toward giving it up.
      assert.deepEqual(outcome.state, { ...state, stalls: 1 });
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

  describe("search provider failures", () => {
    const schema = { attributes: [makeAttribute({ slug: "name" })], object: makeObject() };
    const input = { limit: 5, object: "object-1", query: "Fintech startups" };

    it("fails the run, in safe words, when every provider failed", async () => {
      const { log, run } = makeRun();
      const { outcome } = await withFetch(
        () => Promise.resolve(new Response('{"error":"Invalid API key"}', { status: 401 })),
        () =>
          stepToEnd({
            context: (step) => makeContext({ schema, secrets: exaOnly, signal: step.signal }),
            input,
            run,
          }),
      );
      assert.equal(
        outcome.failure,
        "Every search provider failed: Exa rejected the API key — update it in Settings → Plugins.",
      );
      assert.equal(outcome.result, undefined);
      assert.ok(log.includes("warn: Exa rejected the API key — update it in Settings → Plugins."));
      assert.ok(!log.some((line) => line.includes("Invalid API key")));
    });

    it("finishes the run when one provider answered, even with nothing", async () => {
      const { log, run } = makeRun();
      const { outcome } = await withFetch(exaRateLimited, () =>
        stepToEnd({
          context: (step) => makeContext({ schema, secrets: exaAndParallel, signal: step.signal }),
          input,
          run,
        }),
      );
      assert.equal(outcome.failure, undefined);
      assert.deepEqual(outcome.result, {
        cancelled: false,
        created: 0,
        failed: 0,
        recordIds: [],
        skipped: 0,
      });
      assert.ok(log.includes("warn: Exa rate-limited the search."));
      assert.equal(findRecordsJob.state.parse(outcome.state).providerSuccesses, 1);
    });

    it("reads the candidates earlier queries found when the last query's providers fail", async () => {
      const { log, run } = makeRun();
      // Query 1 of 2 found two pages.
      const state = savedState({
        candidates: [candidate("https://acme.example/"), candidate("https://beta.example/")],
        phase: "search",
        queries: ["q1", "q2"],
      });
      const outcome = await withFetch(
        () => Promise.resolve(new Response("rate limited", { status: 429 })),
        () =>
          findRecordsJob.step({
            ctx: makeContext({ schema, secrets: exaOnly }),
            input,
            run,
            state,
          }),
      );
      assert.equal(outcome.failure, undefined);
      assert.equal(outcome.done, false);
      const next = findRecordsJob.state.parse(outcome.state);
      assert.equal(next.phase, "extract");
      assert.deepEqual(
        next.candidates.map((queued) => queued.url),
        ["https://acme.example/", "https://beta.example/"],
      );
      assert.ok(log.includes("warn: Exa rate-limited the search."));
    });

    it("gives up a query whose search outlasts every step's time, as timed out", async () => {
      let current = new AbortController();
      let providerCalls = 0;
      // Exa answers only once the step's time ran out, every time.
      const hang: typeof fetch = async (_url, init) => {
        providerCalls += 1;
        setTimeout(() => current.abort(), 1);
        if (init?.signal) {
          await once(init.signal, "abort");
        }
        throw new DOMException("The operation timed out.", "TimeoutError");
      };
      const { run } = makeRun();
      const { outcome, steps } = await withFetch(hang, () =>
        stepToEnd({
          context: (step) => {
            current = step;
            return makeContext({ schema, secrets: exaOnly, signal: step.signal });
          },
          input,
          run,
        }),
      );
      // Planning, then the one query three times.
      assert.equal(steps, 4);
      assert.equal(providerCalls, 3);
      assert.equal(outcome.failure, "Every search provider failed: Exa timed out.");
    });
  });

  describe("candidates cut short by the step's time", () => {
    const schema = { attributes: [makeAttribute({ slug: "name" })], object: makeObject() };
    const input = { limit: 5, object: "object-1", query: "Fintech startups" };

    it("keeps an interrupted candidate queued and the rest of the batch recorded", async () => {
      const store = makeRecordStore();
      const { run } = makeRun();
      const state = savedState({
        candidates: [candidate("https://a.example/"), candidate("https://b.example/")],
      });

      // Step 1: a.example is read at once; b.example's extraction is still running when the
      // step's time runs out.
      const step1 = new AbortController();
      const slowModel = extractingModel("b.example");
      const first = await findRecordsJob.step({
        ctx: makeContext({
          ai: { model: () => Promise.resolve(slowModel), modelId: () => Promise.resolve("m") },
          records: store.records,
          schema,
          signal: step1.signal,
          web: {
            fetchPage: (url) => {
              if (url.includes("b.example")) {
                setTimeout(() => step1.abort(), 20);
              }
              return loadedPage(url);
            },
          },
        }),
        input,
        run,
        state,
      });
      assert.equal(first.done, false);
      assert.equal(first.state.created, 1);
      assert.deepEqual(first.state.recordIds, ["1"]);
      assert.deepEqual(
        first.state.candidates.map((queued) => queued.url),
        ["https://b.example/"],
      );

      // Step 2, with time to spare, takes b.example from the front of the queue.
      const model = extractingModel(null);
      const { outcome } = await stepToEnd({
        context: (step) =>
          makeContext({
            ai: { model: () => Promise.resolve(model), modelId: () => Promise.resolve("m") },
            records: store.records,
            schema,
            signal: step.signal,
            web: { fetchPage: loadedPage },
          }),
        input,
        run,
        state: structuredClone(first.state),
      });
      assert.deepEqual(outcome.result, {
        cancelled: false,
        created: 2,
        failed: 0,
        recordIds: ["1", "2"],
        skipped: 0,
      });
      assert.deepEqual(
        store.rows.map((row) => row.values["attr-name"]),
        ["Acme", "Beta"],
      );
    });

    it("gives up a candidate whose page outlasts every step's time", async () => {
      const store = makeRecordStore();
      const { log, run } = makeRun();
      const { outcome, steps } = await stepToEnd({
        context: (step) =>
          makeContext({
            records: store.records,
            schema,
            signal: step.signal,
            web: {
              // Like the real fetch: null (never a throw) once the step's signal aborts.
              fetchPage: async () => {
                setTimeout(() => step.abort(), 1);
                await once(step.signal, "abort");
                return null;
              },
            },
          }),
        input,
        run,
        state: savedState({ candidates: [candidate("https://a.example/")] }),
      });
      assert.equal(steps, 3);
      assert.deepEqual(outcome.result, {
        cancelled: false,
        created: 0,
        failed: 1,
        recordIds: [],
        skipped: 0,
      });
      assert.deepEqual(store.rows, []);
      assert.ok(log.includes("warn: Failed on https://a.example/: took too long"));
    });
  });

  describe("slow candidates", () => {
    const schema = { attributes: [makeAttribute({ slug: "name" })], object: makeObject() };
    const slowUrl = "https://slow.example/";

    it("gives up a candidate cut short 3 times, while the rest of its batches finish", async () => {
      const store = makeRecordStore();
      const { log, run } = makeRun();
      const fast = Array.from({ length: 9 }, (_, index) => candidate(`https://c${index}.example/`));
      let slowFetches = 0;
      let slowModelCalls = 0;
      // The slow page's extraction always outlasts the step: the step's time runs out mid-call.
      const model = (step: AbortController) =>
        new MockLanguageModelV4({
          doGenerate: (options) => {
            if (JSON.stringify(options.prompt).includes(slowUrl) && options.abortSignal) {
              slowModelCalls += 1;
              setTimeout(() => step.abort(), 20);
              return abortRejection(options.abortSignal);
            }
            return Promise.resolve({
              content: [
                { text: JSON.stringify({ isMatch: true, name: "X", values: {} }), type: "text" },
              ],
              finishReason,
              usage,
              warnings: [],
            });
          },
        });
      const { outcome, steps } = await stepToEnd({
        context: (step) => {
          const stepModel = model(step);
          return makeContext({
            ai: { model: () => Promise.resolve(stepModel), modelId: () => Promise.resolve("m") },
            records: store.records,
            schema,
            signal: step.signal,
            web: {
              fetchPage: (url) => {
                if (url === slowUrl) {
                  slowFetches += 1;
                }
                return loadedPage(url);
              },
            },
          });
        },
        input: { limit: 100, object: "object-1", query: "q" },
        run,
        state: savedState({ candidates: [candidate(slowUrl), ...fast] }),
      });
      assert.equal(steps, 3);
      assert.equal(slowFetches, 3);
      assert.equal(slowModelCalls, 3);
      assert.deepEqual(outcome.result, {
        cancelled: false,
        created: 9,
        failed: 1,
        recordIds: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
        skipped: 0,
      });
      assert.deepEqual(findRecordsJob.state.parse(outcome.state).interruptions, {});
      assert.ok(log.includes(`warn: Failed on ${slowUrl}: took too long`));
    });

    it("fails a slow page fetch plus a slow extraction within the step", async () => {
      const step = new AbortController();
      let extractionSignal: AbortSignal | undefined;
      const hangingModel = new MockLanguageModelV4({
        doGenerate: async (options) => {
          extractionSignal = options.abortSignal;
          if (options.abortSignal) {
            await once(options.abortSignal, "abort");
          }
          throw options.abortSignal?.reason;
        },
      });
      const budget = { minExtractMs: 10, totalMs: 400 };
      // AbortSignal.timeout doesn't keep the process alive; a server would.
      const keepAlive = setInterval(() => null, 50);
      const startedAt = Date.now();
      const outcome = await processCandidate({
        budget,
        candidate: candidate("https://a.example/"),
        ctx: makeContext({
          schema,
          signal: step.signal,
          web: {
            fetchPage: async (url) => {
              await sleep(200);
              return loadedPage(url);
            },
          },
        }),
        target: {
          fields: [],
          labelAttribute: null,
          model: hangingModel,
          object: makeObject(),
          query: "q",
          urlAttribute: null,
        },
      });
      const elapsed = Date.now() - startedAt;
      clearInterval(keepAlive);
      assert.deepEqual(outcome, { error: "the model took too long", kind: "failed" });
      assert.equal(step.signal.aborted, false);
      assert.ok(extractionSignal?.aborted);
      // The extraction got what the fetch left of the budget, not a budget of its own.
      assert.ok(elapsed >= budget.totalMs - 20, `took ${elapsed} ms`);
      assert.ok(elapsed < budget.totalMs + 150, `took ${elapsed} ms`);
    });
  });

  describe("run log", () => {
    const schema = { attributes: [makeAttribute({ slug: "name" })], object: makeObject() };
    const input = { limit: 5, object: "object-1", query: "Fintech startups" };

    it("never repeats a provider's error text, which can echo the key", async () => {
      const model = rejectingModel();
      const ai = { model: () => Promise.resolve(model), modelId: () => Promise.resolve("m") };
      const { log, run } = makeRun();
      await findRecordsJob.step({ ctx: makeContext({ ai, schema }), input, run, state: null });
      const state = savedState({ candidates: [candidate("https://a.example/")] });
      const ctx = makeContext({
        ai,
        schema,
        web: { fetchPage: (url) => Promise.resolve({ text: "Acme", title: "Acme", url }) },
      });
      await findRecordsJob.step({ ctx, input, run, state });

      assert.ok(
        log.includes(
          "warn: Planning failed: the model provider rejected the API key — check Settings → AI & agents. Searching for the request as written.",
        ),
      );
      assert.ok(
        log.includes(
          "warn: Failed on https://a.example/: the model provider rejected the API key — check Settings → AI & agents",
        ),
      );
      assert.ok(!log.some((line) => line.includes("sk-proj")));
      assert.ok(!log.some((line) => line.includes("Incorrect API key provided")));
    });
  });
});
