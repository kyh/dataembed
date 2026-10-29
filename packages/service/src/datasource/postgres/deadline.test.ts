import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { DataSourceError } from "../errors";
import { withDeadline } from "./deadline";

describe("withDeadline", () => {
  test("settles with the work when it finishes in time", async () => {
    let fired = false;
    const value = await withDeadline(Promise.resolve(42), 1000, () => {
      fired = true;
    });
    assert.equal(value, 42);
    assert.equal(fired, false);
  });

  test("passes the work's own failure through", async () => {
    await assert.rejects(
      withDeadline(Promise.reject(new Error("boom")), 1000, () => null),
      /boom/u,
    );
  });

  test("fails with a timeout, after calling onTimeout, when the work is too slow", async () => {
    const work = new AbortController();
    const started = Date.now();
    await assert.rejects(
      withDeadline(delay(5000, undefined, { signal: work.signal }), 30, () => work.abort()),
      (thrown: Error) => thrown instanceof DataSourceError && thrown.code === "timeout",
    );
    assert.equal(work.signal.aborted, true, "onTimeout ran");
    assert.ok(Date.now() - started < 1000);
  });

  test("fails with the error `expired` makes, when given", async () => {
    const work = new AbortController();
    await assert.rejects(
      withDeadline(
        delay(5000, undefined, { signal: work.signal }),
        30,
        () => work.abort(),
        () => new Error("Too slow"),
      ),
      /^Error: Too slow$/u,
    );
  });
});
