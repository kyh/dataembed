import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { ORPCError } from "@orpc/client";

import type {
  ImportFailure,
  ImportRecordsInput,
  ImportRefusedData,
  ImportResult,
} from "@repo/contract/record/import-schema";
import { MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";

import type { ImportMode, ImportRequest, ImportRow, ImportRun } from "./import-run";
import { lineOf, rowsSentBy, runImport } from "./import-run";

const rowsOf = (count: number): ImportRow[] =>
  Array.from({ length: count }, (_, index) => ({ index, values: { name: `Row ${index}` } }));

/** Two of these are past the bytes one batch carries. */
const bigRow = (index: number): ImportRow => ({ index, values: { notes: "x".repeat(600_000) } });

const requestOf = <M extends ImportMode>(
  mode: M,
  rows: readonly ImportRow[],
): ImportRequest<M> => ({
  mode,
  object: "companies",
  options: { match: ["name"], onConflict: "update" },
  rows,
});

const checked = (input: ImportRecordsInput, failures: ImportFailure[] = []): ImportResult => ({
  dryRun: true,
  failed: failures.length,
  failures,
  inserted: input.rows.length - failures.length,
  skipped: 0,
  updated: 0,
});

const written = (input: ImportRecordsInput, activityIds: string[] = []): ImportResult => ({
  activityIds,
  dryRun: false,
  inserted: input.rows.length,
  skipped: 0,
  updated: 0,
});

const failure = (index: number): ImportFailure => ({
  attributeId: null,
  index,
  message: "Name is required.",
});

const refused = (data: ImportRefusedData) =>
  new ORPCError("BAD_REQUEST", { data, message: "Name is required. The batch wrote nothing." });

const lostCommit = () =>
  new ORPCError("BAD_GATEWAY", {
    data: { reason: "may-have-saved" },
    message: "The change may have been saved. Check before trying again.",
  });

/**
 * The server as `call` sees it: `answer` gives each call's answer by its place. A held server
 * answers a call only when the test lets it, oldest first.
 */
const fakeServer = (
  answer: (input: ImportRecordsInput, at: number) => ImportResult | Error,
  { held = false } = {},
) => {
  const inputs: ImportRecordsInput[] = [];
  const waiting: (() => void)[] = [];
  const runs: ImportRun[] = [];
  const controller = new AbortController();
  let inFlight = 0;
  let mostInFlight = 0;
  const call = async (input: ImportRecordsInput) => {
    const at = inputs.push(input) - 1;
    inFlight += 1;
    mostInFlight = Math.max(mostInFlight, inFlight);
    if (held) {
      const gate = Promise.withResolvers<null>();
      waiting.push(() => gate.resolve(null));
      await gate.promise;
    }
    inFlight -= 1;
    const result = answer(input, at);
    if (result instanceof Error) {
      throw result;
    }
    return result;
  };
  return {
    /** Lets the oldest waiting call answer, then lets the run go on. */
    answerNext: async () => {
      waiting.shift()?.();
      await settle();
    },
    inputs,
    mostInFlight: () => mostInFlight,
    run: (request: ImportRequest) =>
      runImport(request, {
        call,
        onProgress: (run) => runs.push(run),
        signal: controller.signal,
      }),
    runs,
    stop: () => controller.abort(),
  };
};

describe("runImport", () => {
  test("sends batches of MAX_IMPORT_ROWS one at a time, in order, dry only for a check", async () => {
    const rows = rowsOf(MAX_IMPORT_ROWS * 2 + 1);
    const check = fakeServer((input) => checked(input));
    await check.run(requestOf("check", rows));
    assert.deepEqual(
      check.inputs.map((input) => input.rows.length),
      [MAX_IMPORT_ROWS, MAX_IMPORT_ROWS, 1],
    );
    assert.deepEqual(
      check.inputs.flatMap((input) => input.rows),
      rows.map((row) => row.values),
    );
    assert.ok(check.inputs.every((input) => input.dryRun));
    assert.equal(check.mostInFlight(), 1);

    const write = fakeServer((input) => written(input));
    await write.run(requestOf("import", rows));
    assert.ok(write.inputs.every((input) => !input.dryRun));
    assert.equal(write.mostInFlight(), 1);
    assert.deepEqual(
      write.inputs.map((input) => [input.object, input.match, input.onConflict]),
      Array.from({ length: 3 }, () => ["companies", ["name"], "update"]),
    );
  });

  test("sends a row past the bytes a batch carries in a call of its own", async () => {
    const server = fakeServer((input) => written(input));
    await server.run(requestOf("import", [bigRow(0), bigRow(1)]));
    assert.deepEqual(
      server.inputs.map((input) => input.rows.length),
      [1, 1],
    );
  });

  test("a check says it is checking before it calls, and folds its batches by file line", async () => {
    const rows = rowsOf(MAX_IMPORT_ROWS * 2);
    const server = fakeServer((input) => checked(input, [failure(3)]));
    const answer = server.run(requestOf("check", rows));
    assert.deepEqual(server.runs, [{ done: 0, phase: "checking", total: rows.length }]);
    const run = await answer;
    assert.ok(run.phase === "checked");
    assert.deepEqual(
      run.failures.map((listed) => listed.index),
      [3, MAX_IMPORT_ROWS + 3],
    );
    assert.equal(run.failed, 2);
    assert.deepEqual(run.would, { inserted: rows.length - 2, skipped: 0, updated: 0 });
    assert.deepEqual(
      run.next?.rows.map((row) => row.index),
      rows.map((row) => row.index).filter((index) => index !== 3 && index !== MAX_IMPORT_ROWS + 3),
      "the import leaves out exactly the rows that fail",
    );
    assert.equal(run.next?.mode, "import");
  });

  test("a check no row fails vouches for importing every row, as checked", async () => {
    const request = requestOf("check", rowsOf(3));
    const run = await fakeServer((input) => checked(input)).run(request);
    assert.ok(run.phase === "checked");
    assert.deepEqual(run.next, { ...request, mode: "import" });
  });

  test("a check vouches for no import when a failing row goes unlisted or none passes", async () => {
    const unlisted = await fakeServer((input) => ({
      ...checked(input, [failure(0)]),
      failed: 2,
    })).run(requestOf("check", rowsOf(3)));
    assert.ok(unlisted.phase === "checked");
    assert.equal(unlisted.next, null);

    const nonePasses = await fakeServer((input) => checked(input, [failure(0), failure(1)])).run(
      requestOf("check", rowsOf(2)),
    );
    assert.ok(nonePasses.phase === "checked");
    assert.equal(nonePasses.next, null);
  });

  test("stopping a check settles idle at once and drops the answer it waited for", async () => {
    const server = fakeServer((input) => checked(input), { held: true });
    const answer = server.run(requestOf("check", rowsOf(MAX_IMPORT_ROWS * 2 + 1)));
    await server.answerNext();
    assert.equal(server.inputs.length, 2);
    server.stop();
    assert.deepEqual(await answer, { phase: "idle" });
    const shown = server.runs.length;
    await server.answerNext();
    assert.equal(server.inputs.length, 2, "no call after the stop");
    assert.equal(server.runs.length, shown, "nothing shown after it settled");
  });

  test("stopping an import counts the batch in flight and leaves a check of the rest", async () => {
    const rows = rowsOf(MAX_IMPORT_ROWS * 2 + 1);
    const server = fakeServer((input, at) => written(input, [`edit-${at}`]), { held: true });
    const answer = server.run(requestOf("import", rows));
    await server.answerNext();
    server.stop();
    assert.deepEqual(server.runs.at(-1), {
      done: MAX_IMPORT_ROWS,
      phase: "importing",
      stopping: true,
      total: rows.length,
    });
    await server.answerNext();
    const run = await answer;
    assert.ok(run.phase === "importStopped");
    assert.deepEqual(run.written, {
      activityIds: ["edit-0", "edit-1"],
      inserted: MAX_IMPORT_ROWS * 2,
      skipped: 0,
      updated: 0,
    });
    assert.deepEqual(run.rest, { ...requestOf("check", rows.slice(MAX_IMPORT_ROWS * 2)) });
    assert.equal(server.inputs.length, 2);
    assert.deepEqual(
      rowsSentBy(requestOf("import", rows), run),
      rows.slice(0, MAX_IMPORT_ROWS * 2).map((row) => row.index),
    );
  });

  test("stopping an import during its last batch settles imported", async () => {
    const server = fakeServer((input) => written(input), { held: true });
    const answer = server.run(requestOf("import", rowsOf(2)));
    server.stop();
    await server.answerNext();
    const run = await answer;
    assert.equal(run.phase, "imported");
  });

  test("a refused import batch names the file's line, keeps what it wrote, and the rest", async () => {
    // Rows 1 and 2 were left out after a check, so a batch's places aren't the file's.
    const rows = rowsOf(MAX_IMPORT_ROWS * 2 + 3).filter((row) => row.index > 2 || row.index === 0);
    const server = fakeServer((input, at) =>
      at === 1 ? refused({ index: 1 }) : written(input, ["edit-0"]),
    );
    const run = await server.run(requestOf("import", rows));
    assert.ok(run.phase === "importFailed");
    assert.equal(run.index, rows[MAX_IMPORT_ROWS + 1]?.index);
    assert.equal(run.index, MAX_IMPORT_ROWS + 3);
    assert.equal(run.message, "Name is required. The batch wrote nothing.");
    assert.deepEqual(run.written, {
      activityIds: ["edit-0"],
      inserted: MAX_IMPORT_ROWS,
      skipped: 0,
      updated: 0,
    });
    assert.deepEqual(run.rest, requestOf("check", rows.slice(MAX_IMPORT_ROWS)));
    assert.equal(server.inputs.length, 2);
    assert.deepEqual(
      rowsSentBy(requestOf("import", rows), run),
      rows.slice(0, MAX_IMPORT_ROWS).map((row) => row.index),
    );
  });

  test("a batch whose COMMIT got no answer is left out of what's checked next", async () => {
    const rows = rowsOf(MAX_IMPORT_ROWS * 2 + 1);
    const request = requestOf("import", rows);
    const run = await fakeServer((input, at) => (at === 1 ? lostCommit() : written(input))).run(
      request,
    );
    assert.ok(run.phase === "importUnconfirmed");
    assert.deepEqual(run.lines, {
      from: lineOf(MAX_IMPORT_ROWS),
      to: lineOf(MAX_IMPORT_ROWS * 2 - 1),
    });
    assert.deepEqual(run.rest, requestOf("check", rows.slice(MAX_IMPORT_ROWS * 2)));
    assert.deepEqual(
      rowsSentBy(request, run),
      rows.slice(0, MAX_IMPORT_ROWS * 2).map((row) => row.index),
      "the batch that may have landed counts as sent",
    );
  });

  test("an unanswered COMMIT of the last batch leaves nothing to check", async () => {
    const request = requestOf("import", rowsOf(2));
    const run = await fakeServer(() => lostCommit()).run(request);
    assert.ok(run.phase === "importUnconfirmed");
    assert.deepEqual(run.lines, { from: 2, to: 3 });
    assert.equal(run.rest, null);
    assert.deepEqual(rowsSentBy(request, run), [0, 1]);
  });

  test("a refused check says why, with no counts, whatever answered before it", async () => {
    const server = fakeServer((input, at) =>
      at === 1 ? new Error("Table changed.") : checked(input),
    );
    const run = await server.run(requestOf("check", rowsOf(MAX_IMPORT_ROWS + 1)));
    assert.deepEqual(run, { message: "Table changed.", phase: "checkFailed" });
  });
});
