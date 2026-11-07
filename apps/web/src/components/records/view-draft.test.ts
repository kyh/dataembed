import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, test } from "node:test";
import { setImmediate as settle, setTimeout as sleep } from "node:timers/promises";

import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";

import type { ViewSave } from "./view-draft";
import { createViewDraft, nextViewSave } from "./view-draft";

const BOARD = "kanban/board";
const ATTRIBUTE = "00000000-0000-4000-8000-000000000001";
const short: ViewConfig = emptyViewConfig();
const tall: ViewConfig = { ...short, rowHeight: "tall" };
const medium: ViewConfig = { ...short, rowHeight: "medium" };
const openDeals: ViewConfig["filter"] = {
  conditions: [{ attributeId: ATTRIBUTE, operator: "iLike", value: "open" }],
  join: "and",
};
const byName: ViewConfig["sorts"] = [{ attributeId: ATTRIBUTE, direction: "asc" }];

/** `config` with a filter row added before its value was typed: the draft keeps it, no save does. */
const unfinished = (config: ViewConfig): ViewConfig => ({
  ...config,
  filter: { conditions: [{ attributeId: ATTRIBUTE, operator: "iLike", value: "" }], join: "and" },
});

/** The view after `save`, as `views.update` merges a patch: what it leaves out stays. */
const applied = (stored: ViewConfig, { config, options }: ViewSave): ViewConfig => ({
  ...stored,
  ...config,
  options: options
    ? { ...stored.options, [BOARD]: { ...stored.options[BOARD], ...options } }
    : stored.options,
});

/**
 * A server whose requests stay in flight until the test answers them: `answer(i)` saves request
 * `i`, `refuse(i)` fails it, and `elsewhere` changes the view from outside this tab.
 */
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
    if (!saved[index]) {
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
    answer: (index: number) => reply(index, true),
    elsewhere: (change: Partial<ViewConfig>) => {
      stored = { ...stored, ...change };
      return stored;
    },
    heights: () => sent.map((save) => save.config?.rowHeight),
    refuse: (index: number) => reply(index, false),
    send,
    sent,
    stored: () => stored,
  };
};

type Server = ReturnType<typeof slowServer>;

/** A draft on `server`'s view whose saves go out only when a test flushes them. */
const draftOn = (server: Server) =>
  createViewDraft({ delayMs: 60_000, saved: server.stored(), send: server.send, type: BOARD });

type Draft = ReturnType<typeof draftOn>;

/** Changes the draft to `next` and saves it at once. */
const save = (draft: Draft, next: ViewConfig) => {
  draft.change(() => next);
  return draft.flush();
};

/** How often the draft changes from now on. */
const countChanges = (draft: Draft) => {
  let changes = 0;
  draft.subscribe(() => {
    changes += 1;
  });
  return () => changes;
};

describe("nextViewSave", () => {
  test("names only the shared parts that changed, without options when they didn't", () => {
    assert.deepEqual(nextViewSave(short, unfinished(tall), BOARD), {
      config: { rowHeight: "tall" },
    });
    assert.deepEqual(nextViewSave(short, { ...tall, filter: openDeals, sorts: byName }, BOARD), {
      config: { filter: openDeals, rowHeight: "tall", sorts: byName },
    });
  });

  test("sends nothing for what the view already stores (or is about to)", () => {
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
    // Another type's options are the draft's own business: this view's type is the board.
    const other: ViewConfig = { ...grouped, options: { ...grouped.options, table: { x: 1 } } };
    assert.equal(nextViewSave(grouped, other, BOARD), null);
    assert.deepEqual(nextViewSave(grouped, { ...other, rowHeight: "tall" }, BOARD), {
      config: { rowHeight: "tall" },
    });
  });
});

describe("saving a draft", () => {
  test("a change is saved after the quiet period, the last of a burst once", async () => {
    const server = slowServer();
    const draft = createViewDraft({
      delayMs: 5,
      saved: short,
      send: server.send,
      type: BOARD,
    });
    draft.change(() => medium);
    draft.change(() => tall);
    assert.equal(draft.current().rowHeight, "tall");
    assert.deepEqual(server.heights(), []);
    await sleep(30);
    assert.deepEqual(server.heights(), ["tall"]);
    server.answer(0);
    await draft.flush();
  });

  test("a draft goes out as `prepareWith` says, the draft itself untouched", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.prepareWith((config) => ({ ...config, rowHeight: "medium" }));
    const done = save(draft, tall);
    await settle();
    assert.deepEqual(server.heights(), ["medium"]);
    assert.equal(draft.current().rowHeight, "tall");
    server.answer(0);
    await done;
  });

  test("a change undone while its save is in flight is saved too, after it", async () => {
    const server = slowServer();
    const draft = draftOn(server);

    const first = save(draft, tall);
    await settle();
    assert.deepEqual(server.heights(), ["tall"]);

    // Back to what the view stored before the first save: still a change from what was sent.
    const second = save(draft, short);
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
    const draft = draftOn(server);
    const saves = [save(draft, tall), save(draft, medium), save(draft, short)];
    for (const index of [0, 1, 2]) {
      await settle();
      server.answer(index);
    }
    await Promise.all(saves);
    assert.deepEqual(server.heights(), ["tall", "medium", "short"]);
  });

  test("a draft that stores the same as the last one sent is skipped", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    const again = save(draft, unfinished(tall));
    await settle();
    server.answer(0);
    await Promise.all([first, again]);
    assert.deepEqual(server.heights(), ["tall"]);
  });

  test("a failed save is forgotten: the next draft is compared with what the view stores", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const failed = save(draft, tall);
    await settle();
    server.refuse(0);
    // The queue goes on: the save's mutation shows its failure.
    await failed;

    // The view still stores "short", so going back to it sends nothing; "tall" again does.
    await save(draft, short);
    const retry = save(draft, tall);
    await settle();
    server.answer(1);
    await retry;
    assert.deepEqual(server.heights(), ["tall", "tall"]);
  });

  test("an options change sends only the options", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const done = save(draft, { ...short, options: { [BOARD]: { groupBy: "stage" } } });
    await settle();
    server.answer(0);
    await done;
    assert.deepEqual(server.sent, [{ options: { groupBy: "stage" } }]);
  });
});

describe("a view changed elsewhere", () => {
  test("reaches the draft when nothing is pending", () => {
    const server = slowServer();
    const draft = draftOn(server);
    const changes = countChanges(draft);
    draft.stored(server.elsewhere({ filter: openDeals, sorts: byName }));
    assert.deepEqual(draft.current().filter, openDeals);
    assert.deepEqual(draft.current().sorts, byName);
    assert.equal(changes(), 1);
  });

  test("survives a local change, which names only its own part", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.stored(server.elsewhere({ filter: openDeals }));

    const done = save(draft, { ...draft.current(), rowHeight: "tall" });
    await settle();
    server.answer(0);
    await done;

    assert.deepEqual(server.sent, [{ config: { rowHeight: "tall" } }]);
    assert.deepEqual(server.stored().filter, openDeals);
    assert.deepEqual(draft.current().filter, openDeals);
  });

  test("arriving while a change waits for its save: both end up stored and shown", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change((config) => ({ ...config, sorts: byName }));

    draft.stored(server.elsewhere({ filter: openDeals }));
    assert.deepEqual(draft.current().filter, short.filter, "the draft takes it after the save");

    const done = draft.flush();
    await settle();
    assert.deepEqual(server.sent, [{ config: { sorts: byName } }]);
    server.answer(0);
    await done;

    assert.deepEqual(server.stored().filter, openDeals);
    assert.deepEqual(server.stored().sorts, byName);
    assert.deepEqual(draft.current().filter, openDeals);
    assert.deepEqual(draft.current().sorts, byName);
  });

  test("arriving while a save is in flight: the draft takes it once the save settles", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const done = save(draft, { ...draft.current(), sorts: byName });
    await settle();

    draft.stored(server.elsewhere({ filter: openDeals }));
    assert.deepEqual(draft.current().filter, short.filter);

    server.answer(0);
    await done;
    assert.deepEqual(draft.current().filter, openDeals);
    assert.deepEqual(draft.current().sorts, byName);
  });

  test("arriving before a save that fails: the draft takes it, and keeps the unsaved change", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const failed = save(draft, { ...draft.current(), sorts: byName });
    await settle();
    draft.stored(server.elsewhere({ filter: openDeals }));
    server.refuse(0);
    await failed;

    assert.deepEqual(draft.current().filter, openDeals);
    assert.deepEqual(draft.current().sorts, byName);
    assert.deepEqual(server.stored().sorts, []);
  });

  test("leaves the parts it didn't change, an unfinished filter row included", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(unfinished);
    await draft.flush();
    draft.stored(server.elsewhere({ sorts: byName }));
    assert.deepEqual(draft.current().sorts, byName);
    assert.equal(draft.current().filter.conditions.length, 1);
  });

  test("a board's option changed elsewhere survives a local change of another option", async () => {
    const server = slowServer({ ...short, options: { [BOARD]: { groupBy: "stage" } } });
    const draft = draftOn(server);
    draft.change((config) => ({
      ...config,
      options: { [BOARD]: { ...config.options[BOARD], hideEmptyGroups: true } },
    }));
    draft.stored(server.elsewhere({ options: { [BOARD]: { groupBy: "owner" } } }));

    const done = draft.flush();
    await settle();
    assert.deepEqual(server.sent, [{ options: { hideEmptyGroups: true } }]);
    server.answer(0);
    await done;

    const options = { [BOARD]: { groupBy: "owner", hideEmptyGroups: true } };
    assert.deepEqual(server.stored().options, options);
    assert.deepEqual(draft.current().options, options);
  });
});

describe("the page's echo of this tab's own saves", () => {
  test("changes nothing, and leaves an unfinished filter row alone", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const done = save(draft, tall);
    await settle();
    server.answer(0);
    await done;

    draft.change(unfinished);
    await draft.flush();
    const changes = countChanges(draft);
    draft.stored(server.stored());
    assert.equal(changes(), 0);
    assert.equal(draft.current().filter.conditions.length, 1);
  });

  test("an older save's echo can't undo a newer change, however the page's renders fall", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    server.answer(0);
    await first;

    // The echo of the first save reaches the page after the next change was made...
    draft.change(() => medium);
    draft.stored(server.stored());
    const second = draft.flush();
    await settle();
    const changes = countChanges(draft);
    server.answer(1);
    // ...and the second save settles before its own echo renders.
    await second;

    assert.equal(draft.current().rowHeight, "medium");
    assert.equal(changes(), 0);
    draft.stored(server.stored());
    assert.equal(changes(), 0);
  });

  test("what the server stored differently from what was sent is what shows", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const done = save(draft, tall);
    await settle();
    server.elsewhere({ columns: [{ attributeId: ATTRIBUTE, hidden: true }] });
    server.answer(0);
    await done;
    assert.deepEqual(draft.current().columns, [{ attributeId: ATTRIBUTE, hidden: true }]);
  });
});
