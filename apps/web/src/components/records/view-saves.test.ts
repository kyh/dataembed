import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";

import type { ViewSave } from "./view-saves";
import { createViewSaves, nextViewSave } from "./view-saves";

const BOARD = "kanban/board";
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
  const sent: ViewSave[] = [];
  const requests: EventTarget[] = [];
  const saved: boolean[] = [];
  const send = async (save: ViewSave) => {
    const index = sent.push(save) - 1;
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
    heights: () => sent.map((save) => save.config?.rowHeight),
    refuse: (index: number) => reply(index, false),
    send,
    sent,
  };
};

describe("nextViewSave", () => {
  test("sends the savable shared parts of a change, without options when they didn't change", () => {
    assert.deepEqual(nextViewSave(short, unfinished(tall), BOARD), {
      config: {
        columns: [],
        filter: { conditions: [], join: "and" },
        rowHeight: "tall",
        sorts: [],
      },
    });
  });

  test("sends nothing for what the view already stores (or is about to)", () => {
    assert.equal(nextViewSave(short, unfinished(short), BOARD), null);
  });

  test("sends the view type's options only when they change", () => {
    const grouped: ViewConfig = { ...short, options: { [BOARD]: { groupBy: "stage" } } };
    assert.deepEqual(nextViewSave(short, grouped, BOARD), { options: { groupBy: "stage" } });
    assert.equal(nextViewSave(grouped, grouped, BOARD), null);
    // Another type's options are the draft's own business: this view's type is the board.
    const other: ViewConfig = { ...grouped, options: { ...grouped.options, table: { x: 1 } } };
    assert.equal(nextViewSave(grouped, other, BOARD), null);
    assert.deepEqual(nextViewSave(grouped, { ...other, rowHeight: "tall" }, BOARD), {
      config: {
        columns: [],
        filter: { conditions: [], join: "and" },
        rowHeight: "tall",
        sorts: [],
      },
    });
  });
});

describe("createViewSaves", () => {
  test("a change undone while its save is in flight is saved too, after it", async () => {
    const server = slowServer();
    const save = createViewSaves({ saved: short, send: server.send, type: BOARD });

    const first = save(tall);
    await settle();
    assert.deepEqual(server.heights(), ["tall"]);

    // Back to what the view stored before the first save: still a change from what was sent.
    const second = save(short);
    await settle();
    assert.deepEqual(server.heights(), ["tall"], "the second save waits for the first to settle");

    server.answer(0);
    await first;
    await settle();
    assert.deepEqual(server.heights(), ["tall", "short"]);
    server.answer(1);
    await second;
  });

  test("saves go out in the order they were made", async () => {
    const server = slowServer();
    const save = createViewSaves({ saved: short, send: server.send, type: BOARD });
    const saves = [save(tall), save(medium), save(short)];
    for (const index of [0, 1, 2]) {
      await settle();
      server.answer(index);
    }
    await Promise.all(saves);
    assert.deepEqual(server.heights(), ["tall", "medium", "short"]);
  });

  test("a draft that stores the same as the last one sent is skipped", async () => {
    const server = slowServer();
    const save = createViewSaves({ saved: short, send: server.send, type: BOARD });
    const first = save(tall);
    const again = save(unfinished(tall));
    await settle();
    server.answer(0);
    await Promise.all([first, again]);
    assert.deepEqual(server.heights(), ["tall"]);
  });

  test("a failed save is forgotten: the next draft is compared with what the view stores", async () => {
    const server = slowServer();
    const save = createViewSaves({ saved: short, send: server.send, type: BOARD });
    const failed = save(tall);
    await settle();
    server.refuse(0);
    // The queue goes on: the save's mutation shows its failure.
    await failed;

    // The view still stores "short", so going back to it sends nothing; "tall" again does.
    await save(short);
    const retry = save(tall);
    await settle();
    server.answer(1);
    await retry;
    assert.deepEqual(server.heights(), ["tall", "tall"]);
  });

  test("an options change sends only the options", async () => {
    const server = slowServer();
    const save = createViewSaves({ saved: short, send: server.send, type: BOARD });
    const done = save({ ...short, options: { [BOARD]: { groupBy: "stage" } } });
    await settle();
    server.answer(0);
    await done;
    assert.deepEqual(server.sent, [{ options: { groupBy: "stage" } }]);
  });
});
