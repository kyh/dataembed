import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { MockLanguageModelV4 } from "ai/test";

import { createAttribute, deleteAttribute, updateAttribute } from "../crm/attributes";
import { getObject } from "../crm/objects";
import { deleteRecords, getRecords, setRecordCells, updateRecord } from "../crm/records";
import { REFUSE, withAppTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import { createCounter, createSwitch } from "../testing/record-state";
import { createRecord } from "../testing/records";
import { until } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createPluginContext } from "./context";
import { loadInstallation } from "./installation-store";
import { getPluginRegistry } from "./registry";

/**
 * ai-enrich's fill job on a real record service, with only the model stood in (the test
 * environment has no AI key): a field that changes or a record that goes while a run computes its
 * cells fails or skips those cells alone, the rest of the batch is filled, and an answer that
 * doesn't fit its field never erases a value. A write held at its booking (it proved its record
 * and took its `seq`, then our database refuses it) lets another write of the cell book first, so
 * the counts are checked against what the cell holds, with no timing involved.
 */
const USAGE = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};

/** Answers each cell with what `answer` returns for its prompt. */
const answering = (answer: (prompt: string) => Promise<JsonValue>) =>
  new MockLanguageModelV4({
    doGenerate: async (options) => {
      const value = await answer(JSON.stringify(options.prompt));
      return {
        content: [
          { text: JSON.stringify({ evidence: null, reasoning: "Why.", value }), type: "text" },
        ],
        finishReason: { raw: "stop", unified: "stop" },
        usage: USAGE,
        warnings: [],
      };
    },
  });

/** More than the fill's concurrency: the last cell starts only after an earlier one finished. */
const NAMES = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];

describe("an AI fill on a real record service", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectWithSchema;
  let recordIds: string[] = [];

  before(async () => {
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    const nameId = companies.attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    const made = await Promise.all(
      NAMES.map((name) =>
        createRecord(fixture.workspace, { object: "companies", values: { [nameId]: name } }),
      ),
    );
    recordIds = made.map(({ record }) => record.id);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  const aiField = async (label: string, plugin: JsonObject) => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { plugin },
      label,
      object: companies.object.id,
      type: "ai-enrich/ai",
    });
    return attribute.id;
  };

  /** Steps the job as the run engine does, with a new context per step, until it is done. */
  const fill = async (attributeIds: string[], model: MockLanguageModelV4, ids = recordIds) => {
    const plugin = getPluginRegistry().plugins.get("ai-enrich");
    const job = plugin?.jobs.get("fill");
    assert.ok(plugin && job);
    const installation = await loadInstallation(fixture.organizationId, plugin.manifest.id);
    const log: string[] = [];
    const logged = (level: string, message: string) => {
      log.push(`${level}: ${message}`);
      return Promise.resolve();
    };
    let state: JsonValue | null = null;
    for (let step = 0; step < 10; step += 1) {
      const ctx = createPluginContext({
        initiator: fixture.workspace,
        installation,
        origin: "test",
        plugin,
        run: null,
        signal: AbortSignal.timeout(30_000),
        startJob: () => Promise.reject(new Error("No runs here.")),
      });
      const outcome = await job.step({
        ctx: {
          ...ctx,
          ai: { model: () => Promise.resolve(model), modelId: () => Promise.resolve("stand-in") },
        },
        input: { attributeIds, object: companies.object.id, onlyEmpty: false, recordIds: ids },
        run: { id: "run", isCancelled: () => Promise.resolve(false), log: logged },
        state,
      });
      ({ state } = outcome);
      if (outcome.done) {
        return { log, result: outcome.result };
      }
    }
    return assert.fail("The job did not finish");
  };

  const cellsOf = async (attributeId: string) => {
    const rows = await getRecords(fixture.workspace, { object: "companies", recordIds });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return recordIds.map((recordId) => {
      const row = byId.get(recordId);
      return {
        error: row?.cells[attributeId]?.error,
        status: row?.cells[attributeId]?.status,
        value: row?.values[attributeId],
      };
    });
  };

  test("a select option removed mid-run fails its cell alone and fills the next", async () => {
    const options = ["High", "Medium", "Low"];
    const priority = await aiField("Priority", {
      options,
      outputType: "select",
      prompt: "Rate {{name}}",
    });
    await setRecordCells(fixture.workspace, {
      cells: [
        { attributeId: priority, recordId: recordIds[0] ?? "", status: "done", value: "Low" },
      ],
      object: companies.object.id,
    });

    // The first cell's option goes while its model call is out; the others answer after that.
    const removed = Promise.withResolvers<null>();
    const model = answering(async (prompt) => {
      if (prompt.includes("Alpha")) {
        await updateAttribute(fixture.workspace, {
          attribute: priority,
          config: { plugin: { options: ["High", "Low"] } },
          object: companies.object.id,
        });
        removed.resolve(null);
        return "Medium";
      }
      await removed.promise;
      return "High";
    });

    const { log, result } = await fill([priority], model);

    const reason = "The model's answer doesn't fit this field. Priority: Pick one of: High, Low";
    assert.deepEqual(result, { cancelled: false, failed: 1, filled: 5, processed: 6 });
    assert.deepEqual(await cellsOf(priority), [
      { error: reason, status: "failed", value: "Low" },
      ...NAMES.slice(1).map(() => ({ error: null, status: "done", value: "High" })),
    ]);
    assert.deepEqual(log, [`warn: 1 cell(s) failed: ${reason}`, "info: Done: 5 filled, 1 failed."]);
  });

  test("a field changed to another output type fails the answers it no longer takes", async () => {
    const score = await aiField("Score", { outputType: "text", prompt: "Score {{name}}" });
    const changed = Promise.withResolvers<null>();
    const model = answering(async (prompt) => {
      if (prompt.includes("Alpha")) {
        await updateAttribute(fixture.workspace, {
          attribute: score,
          config: { plugin: { outputType: "number" } },
          object: companies.object.id,
        });
        changed.resolve(null);
        return "great";
      }
      await changed.promise;
      return "fine";
    });

    const { result } = await fill([score], model);

    // The step's cells were all computed as text; the field takes numbers from then on.
    assert.deepEqual(result, { cancelled: false, failed: 6, filled: 0, processed: 6 });
    const reason = "The model's answer doesn't fit this field. Score: Enter a number";
    assert.deepEqual(
      await cellsOf(score),
      NAMES.map(() => ({ error: reason, status: "failed", value: null })),
    );
  });

  test("a field deleted mid-run: its cells are skipped and the others filled", async () => {
    const doomed = await aiField("Doomed", { prompt: "Doom {{name}}" });
    const kept = await aiField("Kept", { prompt: "Keep {{name}}" });
    const deleted = Promise.withResolvers<null>();
    const model = answering(async (prompt) => {
      if (prompt.includes("Doom Alpha")) {
        await deleteAttribute(fixture.workspace, {
          attribute: doomed,
          object: companies.object.id,
        });
        deleted.resolve(null);
        return "doomed";
      }
      await deleted.promise;
      return prompt.includes("Keep ") ? "kept" : "doomed";
    });

    const { result } = await fill([doomed, kept], model);

    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 6, processed: 12 });
    assert.deepEqual(
      await cellsOf(kept),
      NAMES.map(() => ({ error: null, status: "done", value: "kept" })),
    );
  });

  test("a record deleted mid-run is skipped, not counted as filled", async () => {
    const nameId = companies.attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    const made = await Promise.all(
      ["Doomed Co", "Lasting Co"].map((name) =>
        createRecord(fixture.workspace, { object: "companies", values: { [nameId]: name } }),
      ),
    );
    const [doomed = "", lasting = ""] = made.map(({ record }) => record.id);
    const summary = await aiField("Summary", { prompt: "Sum up {{name}}" });
    const model = answering(async (prompt) => {
      if (prompt.includes("Sum up Doomed Co")) {
        await deleteRecords(fixture.workspace, {
          object: companies.object.id,
          recordIds: [doomed],
        });
      }
      return "Summed up";
    });

    const { log, result } = await fill([summary], model, [doomed, lasting]);

    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 1, processed: 2 });
    assert.deepEqual(log, ["info: Done: 1 filled, 0 failed."]);
    const rows = await getRecords(fixture.workspace, {
      object: "companies",
      recordIds: [doomed, lasting],
    });
    assert.deepEqual(
      rows.map((row) => [row.id, row.values[summary]]),
      [[lasting, "Summed up"]],
    );
  });

  /**
   * Fills `recordId`'s `attributeId`, its writes that `held` (SQL on `NEW`) picks out refused at
   * booking until a person has typed "typed" in that cell: an edit with the higher `seq`, booked
   * first.
   */
  const fillAgainstAnEdit = async (options: {
    attributeId: string;
    held: string;
    model: MockLanguageModelV4;
    recordId: string;
  }) => {
    const { attributeId, held, model, recordId } = options;
    const holding = await createSwitch(true);
    const refused = await createCounter();
    try {
      return await withAppTrigger(
        "record_value",
        fixture.organizationId,
        `IF NEW.attribute_id = '${attributeId}' AND ${held} AND ${holding.on} THEN ${refused.tick} ${REFUSE} END IF;`,
        async () => {
          const filling = fill([attributeId], model, [recordId]);
          await until(
            async () => (await refused.count()) > 0,
            "the write proved its record and is booking",
          );
          await updateRecord(fixture.workspace, {
            object: "companies",
            recordId,
            values: { [attributeId]: "typed" },
          });
          await holding.set(false);
          return await filling;
        },
      );
    } finally {
      await Promise.all([holding.drop(), refused.drop()]);
    }
  };

  test("a cell edited while its answer was being saved keeps the edit, not counted as filled", async () => {
    const [recordId = ""] = recordIds;
    const attributeId = await aiField("Contested", { prompt: "Contest {{name}}" });

    const { log, result } = await fillAgainstAnEdit({
      attributeId,
      held: `NEW.value = '"AI answer"'::jsonb`,
      model: answering(() => Promise.resolve("AI answer")),
      recordId,
    });

    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 0, processed: 1 });
    assert.deepEqual(log, ["info: Done: 0 filled, 0 failed."]);
    const [cell] = await cellsOf(attributeId);
    assert.equal(cell?.value, "typed");
  });

  test("a cell edited before its run's mark landed is left to the edit, the model not asked", async () => {
    const [recordId = ""] = recordIds;
    const attributeId = await aiField("Taken", { prompt: "Take {{name}}" });
    let asked = 0;

    const { result } = await fillAgainstAnEdit({
      attributeId,
      held: "NEW.status = 'running'",
      model: answering(() => {
        asked += 1;
        return Promise.resolve("AI answer");
      }),
      recordId,
    });

    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 0, processed: 1 });
    assert.equal(asked, 0);
    const [cell] = await cellsOf(attributeId);
    assert.equal(cell?.value, "typed");
  });

  test("an answer that isn't a date or URL fails its cell and keeps the value", async () => {
    const cases = [
      { held: "2019-04-01", label: "Founded", outputType: "date", typed: "April 2019" },
      { held: "https://acme.com/", label: "Careers page", outputType: "url", typed: "n/a" },
    ];
    for (const { held, label, outputType, typed } of cases) {
      const attribute = await aiField(label, { outputType, prompt: `Find {{name}}'s ${label}` });
      await setRecordCells(fixture.workspace, {
        cells: recordIds.map((recordId) => ({
          attributeId: attribute,
          recordId,
          status: "done",
          value: held,
        })),
        object: companies.object.id,
      });

      const { result } = await fill(
        [attribute],
        answering(() => Promise.resolve(typed)),
      );

      const reason = `The model's answer didn't fit the ${outputType} format. Run it again or make the prompt more specific.`;
      assert.deepEqual(result, { cancelled: false, failed: 6, filled: 0, processed: 6 });
      assert.deepEqual(
        await cellsOf(attribute),
        NAMES.map(() => ({ error: reason, status: "failed", value: held })),
      );

      const emptied = await fill(
        [attribute],
        answering(() => Promise.resolve(null)),
      );

      assert.deepEqual(emptied.result, { cancelled: false, failed: 0, filled: 6, processed: 6 });
      assert.deepEqual(
        await cellsOf(attribute),
        NAMES.map(() => ({ error: null, status: "done", value: null })),
      );
    }
  });
});
