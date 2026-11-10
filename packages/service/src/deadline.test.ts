import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { DeadlineError, withDeadline } from "./deadline";

const hung = () => sleep(60_000, "late", { ref: false });

const openTimers = () =>
  process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;

const isDeadline = (message: string) => (error: Error) =>
  error instanceof DeadlineError && error.message === message;

describe("withDeadline", () => {
  // Abort timers don't keep the process alive; a server's sockets do. Stand in for them.
  let keepAlive: NodeJS.Timeout | null = null;
  before(() => {
    keepAlive = setInterval(() => null, 1000);
  });
  after(() => {
    clearInterval(keepAlive ?? undefined);
  });

  test("passes through work that settles in time, its value or its failure", async () => {
    const pending = new AbortController().signal;
    assert.equal(await withDeadline(Promise.resolve(42), pending), 42);
    assert.equal(await withDeadline(Promise.resolve(42), 1000), 42);
    await assert.rejects(
      withDeadline(Promise.reject(new Error("plugin failed")), pending),
      /plugin failed/u,
    );
    await assert.rejects(withDeadline(Promise.reject(new Error("boom")), 1000), /boom/u);
  });

  test("a signal: stops waiting once it aborts", async () => {
    const started = Date.now();
    await assert.rejects(
      withDeadline(hung(), AbortSignal.timeout(30), { message: "Too slow" }),
      isDeadline("Too slow"),
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 25 && elapsed < 1000, `${elapsed} ms`);
  });

  test("a signal already aborted fails at once", async () => {
    const started = Date.now();
    await assert.rejects(withDeadline(hung(), AbortSignal.abort()), DeadlineError);
    assert.ok(Date.now() - started < 500);
  });

  test("ms: calls onExpire first, so the caller can cancel, then rejects", async () => {
    const seen: string[] = [];
    const started = Date.now();
    await assert.rejects(
      withDeadline(hung(), 30, { onExpire: () => seen.push("expired") }),
      (error: Error) => {
        seen.push("rejected");
        return isDeadline("It took too long and was stopped.")(error);
      },
    );
    assert.deepEqual(seen, ["expired", "rejected"]);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 25 && elapsed < 1000, `${elapsed} ms`);
  });

  test("ms, with the error the caller makes", async () => {
    const started = Date.now();
    await assert.rejects(
      withDeadline(hung(), 20, { error: () => new RangeError("Too slow") }),
      /^RangeError: Too slow$/u,
    );
    assert.ok(Date.now() - started >= 15);
  });

  test("work that settles first leaves no timer behind", async () => {
    const timers = openTimers();
    assert.equal(await withDeadline(Promise.resolve("done"), 60_000), "done");
    assert.equal(await withDeadline(sleep(10, "slept"), 60_000), "slept");
    await assert.rejects(withDeadline(Promise.reject(new Error("boom")), 60_000), /boom/u);
    assert.equal(openTimers(), timers);
  });
});
