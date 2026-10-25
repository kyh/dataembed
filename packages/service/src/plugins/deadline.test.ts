import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { DeadlineError, withDeadline } from "./deadline";

/** Plugin code that ignores its signal can't hold its caller past the budget (plus grace). */

/** Work that ignores its signal: settles only long after any test is over (and keeps no handle). */
const hung = () => sleep(60_000, "late", { ref: false });

describe("withDeadline", () => {
  // Abort timers don't keep the process alive; a server's sockets do. Stand in for them.
  let keepAlive: NodeJS.Timeout | null = null;
  before(() => {
    keepAlive = setInterval(() => null, 1000);
  });
  after(() => {
    clearInterval(keepAlive ?? undefined);
  });

  test("passes through work that settles in time", async () => {
    assert.equal(await withDeadline(Promise.resolve(42), AbortSignal.timeout(1000)), 42);
    await assert.rejects(
      withDeadline(Promise.reject(new Error("plugin failed")), AbortSignal.timeout(1000)),
      /plugin failed/u,
    );
  });

  test("stops waiting once the signal aborts and the grace has passed", async () => {
    const started = Date.now();
    await assert.rejects(
      withDeadline(hung(), AbortSignal.timeout(30), { graceMs: 40, message: "Too slow" }),
      (error: Error) => error instanceof DeadlineError && error.message === "Too slow",
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 60 && elapsed < 1000, `${elapsed} ms`);
  });

  test("lets work that reacts to the abort finish within the grace", async () => {
    const signal = AbortSignal.timeout(20);
    const polite = (async () => {
      await sleep(40);
      return "wrapped up";
    })();
    assert.equal(await withDeadline(polite, signal, { graceMs: 500 }), "wrapped up");
  });

  test("fails at once for an already aborted signal without grace", async () => {
    await assert.rejects(withDeadline(hung(), AbortSignal.abort()), DeadlineError);
  });
});
