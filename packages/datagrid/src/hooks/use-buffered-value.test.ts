import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";

import type { Pending } from "./use-buffered-value";
import { createValueBuffer } from "./use-buffered-value";

const DELAY_MS = 300;

/** A buffer whose sends and shows land in one log, in the order they happen. */
const logged = (context: TestContext, send: (value: string) => void = () => null) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const log: string[] = [];
  const buffer = createValueBuffer<string>({
    delayMs: DELAY_MS,
    send: (value) => {
      log.push(`send ${value}`);
      send(value);
    },
    show: (pending: Pending<string>) => {
      log.push(pending.kind === "pending" ? `show ${pending.value}` : "show idle");
    },
  });
  return { buffer, log, tick: (ms: number) => context.mock.timers.tick(ms) };
};

describe("a value buffer", () => {
  test("shows each input and sends only the last, once input pauses", (context) => {
    const { buffer, log, tick } = logged(context);
    buffer.input("a");
    tick(DELAY_MS - 1);
    buffer.input("ac");
    buffer.input("acme");
    tick(DELAY_MS - 1);
    assert.deepEqual(log, ["show a", "show ac", "show acme"]);
    tick(1);
    assert.deepEqual(log, ["show a", "show ac", "show acme", "send acme", "show idle"]);
  });

  test("a flush sends what is held once, and nothing when nothing is", (context) => {
    const { buffer, log, tick } = logged(context);
    buffer.flush();
    assert.deepEqual(log, []);
    buffer.input("acme");
    buffer.flush();
    tick(DELAY_MS);
    buffer.flush();
    assert.deepEqual(log, ["show acme", "send acme", "show idle"]);
  });

  test("a commit sends its own value at once, dropping what was held", (context) => {
    const { buffer, log, tick } = logged(context);
    buffer.input("acme");
    buffer.commit("globex");
    tick(DELAY_MS);
    assert.deepEqual(log, ["show acme", "send globex", "show idle"]);
  });

  test("goes idle even when sending throws", (context) => {
    const { buffer, log } = logged(context, () => {
      throw new Error("refused");
    });
    buffer.input("acme");
    assert.throws(() => buffer.flush(), /refused/u);
    assert.deepEqual(log, ["show acme", "send acme", "show idle"]);
    buffer.flush();
    assert.equal(log.length, 3, "nothing is held after the throw");
  });
});
