import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";

import { createViewSaves, nextViewSave } from "./view-saves";

const short: ViewConfig = emptyViewConfig();
const tall: ViewConfig = { ...short, rowHeight: "tall" };
const medium: ViewConfig = { ...short, rowHeight: "medium" };

/** `config` with a filter row added before its value was typed: the draft keeps it, no save does. */
const unfinished = (config: ViewConfig): ViewConfig => ({
  ...config,
  filter: {
    conditions: [
      { attributeId: "00000000-0000-4000-8000-000000000001", operator: "iLike", value: "" },
    ],
    join: "and",
  },
});

/**
 * A server whose requests stay in flight until the test answers them: `answer(i)` saves request
 * `i`, `refuse(i)` fails it.
 */
const slowServer = () => {
  const sent: ViewConfig["rowHeight"][] = [];
  const requests: EventTarget[] = [];
  const saved: boolean[] = [];
  const send = async (config: ViewConfig) => {
    const index = sent.push(config.rowHeight) - 1;
    const request = new EventTarget();
    requests.push(request);
    await once(request, "answered");
    if (!saved[index]) {
      throw new Error("offline");
    }
  };
  const reply = (index: number, ok: boolean) => {
    saved[index] = ok;
    requests[index]?.dispatchEvent(new Event("answered"));
  };
  return {
    answer: (index: number) => reply(index, true),
    refuse: (index: number) => reply(index, false),
    send,
    sent,
  };
};

/** No save in these tests is meant to fail. */
const unexpected = (error: Error) => assert.fail(`unexpected save error: ${error.message}`);

describe("nextViewSave", () => {
  test("sends the savable form of a change", () => {
    assert.deepEqual(nextViewSave(short, unfinished(tall)), tall);
  });

  test("sends nothing for what the view already stores (or is about to)", () => {
    assert.equal(nextViewSave(short, unfinished(short)), null);
  });
});

describe("createViewSaves", () => {
  test("a change undone while its save is in flight is saved too, after it", async () => {
    const server = slowServer();
    const save = createViewSaves({ onError: unexpected, saved: short, send: server.send });

    const first = save(tall);
    await settle();
    assert.deepEqual(server.sent, ["tall"]);

    // Back to what the view stored before the first save: still a change from what was sent.
    const second = save(short);
    await settle();
    assert.deepEqual(server.sent, ["tall"], "the second save waits for the first to settle");

    server.answer(0);
    await first;
    await settle();
    assert.deepEqual(server.sent, ["tall", "short"]);
    server.answer(1);
    await second;
  });

  test("saves go out in the order they were made", async () => {
    const server = slowServer();
    const save = createViewSaves({ onError: unexpected, saved: short, send: server.send });
    const saves = [save(tall), save(medium), save(short)];
    for (const index of [0, 1, 2]) {
      await settle();
      server.answer(index);
    }
    await Promise.all(saves);
    assert.deepEqual(server.sent, ["tall", "medium", "short"]);
  });

  test("a draft that stores the same as the last one sent is skipped", async () => {
    const server = slowServer();
    const save = createViewSaves({ onError: unexpected, saved: short, send: server.send });
    const first = save(tall);
    const again = save(unfinished(tall));
    await settle();
    server.answer(0);
    await Promise.all([first, again]);
    assert.deepEqual(server.sent, ["tall"]);
  });

  test("a failed save is forgotten: the next draft is compared with what the view stores", async () => {
    const server = slowServer();
    const errors: string[] = [];
    const save = createViewSaves({
      onError: (error) => errors.push(error.message),
      saved: short,
      send: server.send,
    });
    const failed = save(tall);
    await settle();
    server.refuse(0);
    await failed;
    assert.deepEqual(errors, ["offline"]);

    // The view still stores "short", so going back to it sends nothing; "tall" again does.
    await save(short);
    const retry = save(tall);
    await settle();
    server.answer(1);
    await retry;
    assert.deepEqual(server.sent, ["tall", "tall"]);
  });
});
