import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import type { ViewConfig } from "@repo/contract/view/view-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";

import type { ViewSave } from "./view-edits.ts";
import { createViewEdits, nextViewSave } from "./view-edits.ts";

const BOARD = "kanban/board";
const FIELD = "00000000-0000-4000-8000-000000000001";
const short: ViewConfig = emptyViewConfig();
const tall: ViewConfig = { ...short, rowHeight: "tall" };
const medium: ViewConfig = { ...short, rowHeight: "medium" };

const openDeals: ViewConfig["filter"] = {
  conditions: [{ field: FIELD, operator: "iLike", value: "open" }],
  join: "and",
};

const byName: ViewConfig["sorts"] = [{ field: FIELD, direction: "asc" }];

const unfinished = (config: ViewConfig) =>
  ({
    ...config,
    filter: { conditions: [{ field: FIELD, operator: "iLike", value: "" }], join: "and" },
  }) satisfies ViewConfig;

const applied = (stored: ViewConfig, { config, options }: ViewSave) => ({
  ...stored,
  ...config,
  options: options
    ? { ...stored.options, [BOARD]: { ...stored.options[BOARD], ...options } }
    : stored.options,
});

const slowServer = (start: ViewConfig = short) => {
  let stored = start;
  const sent: ViewSave[] = [];
  const requests: EventTarget[] = [];
  const saved: boolean[] = [];

  const send = async (save: ViewSave) => {
    const index = sent.push(save) - 1;
    const request = new EventTarget();
    requests.push(request);
    await once(request, "answered");

    if (saved[index] !== true) {
      throw new Error("offline");
    }

    stored = applied(stored, save);

    return stored;
  };

  const reply = (index: number, ok: boolean) => {
    saved[index] = ok;
    requests[index]?.dispatchEvent(new Event("answered"));
  };

  return {
    answer: (index: number) => {
      reply(index, true);
    },
    elsewhere: (change: Partial<ViewConfig>) => {
      stored = { ...stored, ...change };

      return stored;
    },
    heights: () => sent.map((save) => save.config?.rowHeight),
    refuse: (index: number) => {
      reply(index, false);
    },
    send,
    sent,
    stored: () => stored,
  };
};

type Server = ReturnType<typeof slowServer>;

const editsOn = (server: Server, delayMs = 60_000, reread?: () => ViewConfig) => {
  const edits = createViewEdits({
    delayMs,
    saved: server.stored(),
    send: async (change) => {
      const answer = await server.send(change);
      edits.stored(answer);

      if (reread !== undefined) {
        edits.stored(reread());
      }
    },
    type: BOARD,
  });

  return edits;
};

type Edits = ReturnType<typeof editsOn>;

const save = async (edits: Edits, next: ViewConfig) => {
  edits.change(() => next);

  return await edits.flush();
};

const countChanges = (edits: Edits) => {
  let changes = 0;
  let shown = edits.state.get().draft;
  edits.state.subscribe(() => {
    if (edits.state.get().draft !== shown) {
      shown = edits.state.get().draft;
      changes += 1;
    }
  });

  return () => changes;
};

const refusedSave = async (server: Server, edits: Edits, next: ViewConfig) => {
  const failed = save(edits, next);
  await settle();
  server.refuse(server.sent.length - 1);
  assert.equal(await failed, "failed");
};

describe("nextViewSave", () => {
  test("names only the common parts that changed, without options when they didn't", () => {
    assert.deepEqual(nextViewSave(short, unfinished(tall), BOARD), {
      config: { rowHeight: "tall" },
    });
    assert.deepEqual(nextViewSave(short, { ...tall, filter: openDeals, sorts: byName }, BOARD), {
      config: { filter: openDeals, rowHeight: "tall", sorts: byName },
    });
  });

  test("sends nothing for what the view already stores", () => {
    assert.equal(nextViewSave(short, unfinished(short), BOARD), null);
  });

  test("names only the view type's options that changed", () => {
    const grouped: ViewConfig = { ...short, options: { [BOARD]: { groupBy: "stage" } } };
    assert.deepEqual(nextViewSave(short, grouped, BOARD), { options: { groupBy: "stage" } });
    assert.equal(nextViewSave(grouped, grouped, BOARD), null);

    const hiding: ViewConfig = {
      ...short,
      options: { [BOARD]: { groupBy: "stage", hideEmptyGroups: true } },
    };

    assert.deepEqual(nextViewSave(grouped, hiding, BOARD), {
      options: { hideEmptyGroups: true },
    });
    const other: ViewConfig = { ...grouped, options: { ...grouped.options, table: { x: 1 } } };
    assert.equal(nextViewSave(grouped, other, BOARD), null);
  });
});

describe("saving a view's edits", () => {
  test("a change is saved after the quiet period, the last of a burst once", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const server = slowServer();
    const edits = editsOn(server, 5);
    edits.change(() => medium);
    edits.change(() => tall);
    assert.equal(edits.state.get().draft.rowHeight, "tall");
    t.mock.timers.tick(4);
    assert.deepEqual(server.heights(), []);
    t.mock.timers.tick(1);
    await settle();
    assert.deepEqual(server.heights(), ["tall"]);
    server.answer(0);
    await edits.flush();
  });

  test("a draft goes out as `prepareWith` says, the draft itself untouched", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    edits.prepareWith((config) => ({ ...config, rowHeight: "medium" }));
    const done = save(edits, tall);
    await settle();
    assert.deepEqual(server.heights(), ["medium"]);
    assert.equal(edits.state.get().draft.rowHeight, "tall");
    server.answer(0);
    await done;
  });

  test("saves go one at a time, in order; a change undone meanwhile is saved too", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const first = save(edits, tall);
    await settle();
    const second = save(edits, short);
    await settle();
    assert.deepEqual(server.heights(), ["tall"], "the second save waits for the first to settle");
    server.answer(0);
    await settle();
    assert.deepEqual(server.heights(), ["tall", "short"]);
    server.answer(1);
    await Promise.all([first, second]);
    assert.equal(server.stored().rowHeight, "short");
  });

  test("a draft the view already stores is skipped", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const first = save(edits, tall);
    const again = save(edits, unfinished(tall));
    await settle();
    server.answer(0);
    await Promise.all([first, again]);
    assert.deepEqual(server.heights(), ["tall"]);
  });

  test("going back to what the view stores after a failed save sends nothing and clears it", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    assert.equal(edits.state.get().status.kind, "failed");

    assert.equal(await save(edits, short), "saved");
    assert.equal(edits.state.get().status.kind, "saved");
    assert.deepEqual(server.heights(), ["tall"]);
  });

  test("an options change sends only the options", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const done = save(edits, { ...short, options: { [BOARD]: { groupBy: "stage" } } });
    await settle();
    server.answer(0);
    await done;
    assert.deepEqual(server.sent, [{ options: { groupBy: "stage" } }]);
  });

  test("an unfinished filter row sends nothing, and the draft keeps it", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    edits.change(unfinished);
    await edits.flush();
    assert.deepEqual(server.sent, []);
    assert.equal(edits.state.get().draft.filter.conditions.length, 1);
  });
});

describe("a view changed elsewhere", () => {
  test("reaches the draft when nothing is pending", () => {
    const server = slowServer();
    const edits = editsOn(server);
    const changes = countChanges(edits);
    edits.stored(server.elsewhere({ filter: openDeals, sorts: byName }));
    assert.deepEqual(edits.state.get().draft.filter, openDeals);
    assert.deepEqual(edits.state.get().draft.sorts, byName);
    assert.equal(changes(), 1);
  });

  test("arriving while a change waits for its save: both end up stored and shown", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    edits.change((config) => ({ ...config, sorts: byName }));
    edits.stored(server.elsewhere({ filter: openDeals }));
    assert.deepEqual(
      edits.state.get().draft.filter,
      short.filter,
      "the draft takes it after the save",
    );

    const done = edits.flush();
    await settle();
    assert.deepEqual(server.sent, [{ config: { sorts: byName } }]);
    server.answer(0);
    await done;
    assert.deepEqual(edits.state.get().draft.filter, openDeals);
    assert.deepEqual(edits.state.get().draft.sorts, byName);
  });

  test("arriving before a save that fails: the draft takes it, and keeps the unsaved change", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const failed = save(edits, { ...edits.state.get().draft, sorts: byName });
    await settle();
    edits.stored(server.elsewhere({ filter: openDeals }));
    server.refuse(0);
    await failed;
    assert.deepEqual(edits.state.get().draft.filter, openDeals);
    assert.deepEqual(edits.state.get().draft.sorts, byName);
  });

  test("arriving with the reads a save refetches: it shows, though the save's answer is older", async () => {
    const server = slowServer();
    const edits = editsOn(server, 60_000, () => server.elsewhere({ sorts: byName }));
    const done = save(edits, tall);
    await settle();
    server.answer(0);
    await done;
    assert.deepEqual(edits.state.get().draft, { ...tall, sorts: byName });
    assert.equal(edits.state.get().status.kind, "saved");
  });

  test("read before a save is stored, it can't undo that save", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const done = save(edits, tall);
    await settle();
    edits.stored(server.elsewhere({ sorts: byName }));
    server.answer(0);
    await done;
    assert.deepEqual(edits.state.get().draft, { ...tall, sorts: byName });
  });

  test("leaves the parts it didn't change, an unfinished filter row included", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    edits.change(unfinished);
    await edits.flush();
    edits.stored(server.elsewhere({ sorts: byName }));
    assert.deepEqual(edits.state.get().draft.sorts, byName);
    assert.equal(edits.state.get().draft.filter.conditions.length, 1);
  });

  test("a reset elsewhere puts the draft back", () => {
    const server = slowServer(tall);
    const edits = editsOn(server);
    edits.stored(server.elsewhere({ rowHeight: "short" }));
    assert.equal(edits.state.get().draft.rowHeight, "short");
  });
});

describe("the page's echo of this page's own saves", () => {
  test("changes nothing, and leaves an unfinished filter row alone", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const done = save(edits, tall);
    await settle();
    server.answer(0);
    await done;

    edits.change(unfinished);
    await edits.flush();
    const changes = countChanges(edits);
    edits.stored(server.stored());
    assert.equal(changes(), 0);
    assert.equal(edits.state.get().draft.filter.conditions.length, 1);
  });

  test("an older save's echo can't undo a newer change, however the page's renders fall", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const first = save(edits, tall);
    await settle();
    server.answer(0);
    await first;

    edits.change(() => medium);
    edits.stored(server.stored());
    const second = edits.flush();
    await settle();
    const changes = countChanges(edits);
    server.answer(1);
    await second;

    assert.equal(edits.state.get().draft.rowHeight, "medium");
    assert.equal(changes(), 0);
    edits.stored(server.stored());
    assert.equal(changes(), 0);
  });

  test("what the server stored differently from what was sent is what shows", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const done = save(edits, tall);
    await settle();
    server.elsewhere({ columns: [{ field: FIELD, hidden: true }] });
    server.answer(0);
    await done;
    assert.deepEqual(edits.state.get().draft.columns, [{ field: FIELD, hidden: true }]);
  });
});

describe("a save that fails", () => {
  test("leaves the draft failed, saying why, and nothing goes again on its own", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const server = slowServer();
    const edits = editsOn(server, 5);
    edits.change(() => tall);
    t.mock.timers.tick(5);
    await settle();
    server.refuse(0);
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.deepEqual(edits.state.get().status, { kind: "failed", reason: "offline" });
    assert.equal(edits.state.get().draft.rowHeight, "tall", "the draft keeps what didn't save");
    assert.equal(server.sent.length, 1);
  });

  test("a flush retries it: retrying, then saved", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    const retry = edits.flush();
    assert.equal(edits.state.get().status.kind, "retrying");
    await settle();
    assert.deepEqual(server.heights(), ["tall", "tall"]);
    server.answer(1);
    assert.equal(await retry, "saved");
    assert.equal(edits.state.get().status.kind, "saved");
    assert.equal(server.stored().rowHeight, "tall");
  });

  test("a retry refused again is failed again", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    const retry = edits.flush();
    await settle();
    server.refuse(1);
    assert.equal(await retry, "failed");
    assert.equal(edits.state.get().status.kind, "failed");
  });

  test("goes again with the next change, pending until that save settles", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, { ...short, sorts: byName });
    edits.change((config) => ({ ...config, rowHeight: "tall" }));
    assert.equal(edits.state.get().status.kind, "pending");
    const done = edits.flush();
    await settle();
    assert.deepEqual(server.sent[1], { config: { rowHeight: "tall", sorts: byName } });
    server.answer(1);
    assert.equal(await done, "saved");
    assert.equal(edits.state.get().status.kind, "saved");
  });

  test("leaving sends what waits, but never a refusal again", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    edits.leave();
    await settle();
    assert.equal(server.sent.length, 1, "the refusal isn't sent again");
    assert.equal(edits.state.get().status.kind, "failed");

    edits.change(() => medium);
    edits.leave();
    await settle();
    assert.deepEqual(server.heights(), ["tall", "medium"]);
    server.answer(1);
    assert.equal(await edits.flush(), "saved");
  });

  test("discard shows what the view stores and sends nothing; a change on its way stays", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    edits.discard();
    assert.equal(edits.state.get().draft.rowHeight, "short");
    assert.equal(edits.state.get().status.kind, "saved");
    assert.equal(server.sent.length, 1);

    edits.change(() => medium);
    edits.discard();
    assert.equal(edits.state.get().draft.rowHeight, "medium");
    assert.equal(edits.state.get().status.kind, "pending");
    const done = edits.flush();
    await settle();
    server.answer(1);
    assert.equal(await done, "saved");
  });

  test("is cleared when the view comes to store what the draft shows", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    edits.stored(server.elsewhere({ rowHeight: "tall" }));
    assert.equal(edits.state.get().status.kind, "saved");
  });

  test("a flush says failed when the save it waited for was refused, a newer change waiting", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const waited = save(edits, tall);
    await settle();
    edits.change(() => medium);
    server.refuse(0);
    assert.equal(await waited, "failed");
    assert.equal(edits.state.get().status.kind, "pending");

    const done = edits.flush();
    await settle();
    assert.deepEqual(server.heights(), ["tall", "medium"]);
    server.answer(1);
    assert.equal(await done, "saved");
  });
});

describe("requireSaved", () => {
  test("resolves once a waiting change is stored", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    edits.change(() => tall);
    const required = edits.requireSaved();
    await settle();
    server.answer(0);
    await required;
    assert.equal(server.stored().rowHeight, "tall");
    assert.equal(edits.state.get().status.kind, "saved");
  });

  test("rejects when that save is refused, and the draft stays failed", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    edits.change(() => tall);
    const required = edits.requireSaved();
    await settle();
    server.refuse(0);
    await assert.rejects(required, /isn't saved/u);
    assert.equal(edits.state.get().status.kind, "failed");
  });

  test("retries a refused draft first, and resolves if the retry lands", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    await refusedSave(server, edits, tall);
    const required = edits.requireSaved();
    await settle();
    server.answer(1);
    await required;
    assert.deepEqual(server.heights(), ["tall", "tall"]);
    assert.equal(edits.state.get().status.kind, "saved");
  });
});

describe("the save status", () => {
  test("is pending from a change until its save settles, then saved", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    assert.equal(edits.state.get().status.kind, "saved");
    edits.change(() => tall);
    assert.equal(edits.state.get().status.kind, "pending");
    const done = edits.flush();
    await settle();
    assert.equal(edits.state.get().status.kind, "pending");
    server.answer(0);
    await done;
    assert.equal(edits.state.get().status.kind, "saved");
  });

  test("is told to subscribers, and stays the same object while it stays", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    const first = edits.state.get().status;
    const seen: string[] = [];
    let shown = first;
    edits.state.subscribe(() => {
      if (edits.state.get().status !== shown) {
        shown = edits.state.get().status;
        seen.push(shown.kind);
      }
    });
    edits.stored(server.elsewhere({ sorts: byName }));
    assert.equal(edits.state.get().status, first);
    const done = save(edits, tall);
    await settle();
    server.answer(0);
    await done;
    assert.deepEqual(seen, ["pending", "saved"]);
  });

  test("a flush with nothing to save says saved at once, a failure cleared by a read too", async () => {
    const server = slowServer();
    const edits = editsOn(server);
    assert.equal(await edits.flush(), "saved");
    await refusedSave(server, edits, tall);
    edits.stored(server.elsewhere({ rowHeight: "tall" }));
    assert.equal(await edits.flush(), "saved");
    assert.equal(server.sent.length, 1);
  });
});
