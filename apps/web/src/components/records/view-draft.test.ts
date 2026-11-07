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
 * A server whose requests stay in flight until the test answers them, each landing as it is
 * answered: `answer(i)` saves request `i`, unless a later turn landed first, `refuse(i)` fails it,
 * `answerTheRest` saves those in flight and all to come, and `elsewhere` changes the view from
 * outside this tab.
 */
const slowServer = (start: ViewConfig = short) => {
  let stored = start;
  let newestTurn = 0;
  let answering = false;
  const sent: ViewSave[] = [];
  const turns: number[] = [];
  const requests: EventTarget[] = [];
  const saved: boolean[] = [];
  const send = async (save: ViewSave, turn: number) => {
    const index = sent.push(save) - 1;
    turns.push(turn);
    const request = new EventTarget();
    requests.push(request);
    if (answering) {
      saved[index] = true;
    } else {
      await once(request, "answered");
    }
    if (!saved[index]) {
      throw new Error("offline");
    }
    if (turn > newestTurn) {
      newestTurn = turn;
      stored = applied(stored, save);
    }
    return stored;
  };
  const reply = (index: number, ok: boolean) => {
    saved[index] = ok;
    requests[index]?.dispatchEvent(new Event("answered"));
  };
  return {
    answer: (index: number) => reply(index, true),
    answerTheRest: () => {
      answering = true;
      for (const index of requests.keys()) {
        if (saved[index] === undefined) {
          reply(index, true);
        }
      }
    },
    elsewhere: (change: Partial<ViewConfig>) => {
      stored = { ...stored, ...change };
      return stored;
    },
    heights: () => sent.map((save) => save.config?.rowHeight),
    refuse: (index: number) => reply(index, false),
    send,
    sent,
    stored: () => stored,
    turns,
  };
};

type Server = ReturnType<typeof slowServer>;

/** A draft on `server`'s view whose saves go out only when a test flushes them. */
const draftOn = (server: Server, delayMs = 60_000) =>
  createViewDraft({
    delayMs,
    saved: server.stored(),
    send: server.send,
    type: BOARD,
  });

type Draft = ReturnType<typeof draftOn>;

/** Changes the draft to `next` and saves it at once. */
const save = (draft: Draft, next: ViewConfig) => {
  draft.change(() => next);
  return draft.flush();
};

/** Whether `done` has resolved by the time what's under way has settled. */
const resolved = async (done: Promise<void>) => {
  let over = false;
  const watching = async () => {
    await done;
    over = true;
  };
  void watching();
  await settle();
  return over;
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

describe("nextViewSave, with what else the view may store", () => {
  test("names what differs from what's sent and from what's stored without it", () => {
    const sorted: ViewConfig = { ...tall, sorts: byName };
    assert.deepEqual(nextViewSave(tall, sorted, BOARD, [short]), {
      config: { rowHeight: "tall", sorts: byName },
    });
  });

  test("names a change undone, and nothing for a change already sent", () => {
    assert.deepEqual(nextViewSave(tall, short, BOARD, [short]), { config: { rowHeight: "short" } });
    assert.equal(nextViewSave(tall, tall, BOARD, [short]), null);
  });

  test("names a part only an older save set: it can land first", () => {
    const sorted: ViewConfig = { ...short, sorts: byName };
    assert.deepEqual(nextViewSave(short, sorted, BOARD, [short, tall, short]), {
      config: { rowHeight: "short", sorts: byName },
    });
  });

  test("names the options that differ from any", () => {
    const stage: ViewConfig = { ...short, options: { [BOARD]: { groupBy: "stage" } } };
    const hiding: ViewConfig = {
      ...short,
      options: { [BOARD]: { groupBy: "stage", hideEmptyGroups: true } },
    };
    assert.deepEqual(nextViewSave(stage, hiding, BOARD, [short]), {
      options: { groupBy: "stage", hideEmptyGroups: true },
    });
  });
});

describe("saving a draft", () => {
  test("a change is saved after the quiet period, the last of a burst once", async () => {
    const server = slowServer();
    const draft = draftOn(server, 5);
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
    await settle();
    assert.deepEqual(server.heights(), ["tall", "short"]);
    server.answer(1);
    await Promise.all([first, second]);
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

  test("each save takes the next turn, one that failed included", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    server.refuse(0);
    await first;
    const second = save(draft, medium);
    await settle();
    server.answer(1);
    await second;
    assert.deepEqual(server.turns, [1, 2]);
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

describe("leaving the page", () => {
  test("a change still in its quiet period leaves there and then", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(() => tall);
    draft.leave();
    assert.deepEqual(server.heights(), ["tall"], "before anything else gets to run");
    server.answer(0);
    await draft.flush();
  });

  test("a change goes out as `prepareWith` says, as any save does", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.prepareWith((config) => ({ ...config, rowHeight: "medium" }));
    draft.change(() => tall);
    draft.leave();
    assert.deepEqual(server.heights(), ["medium"]);
    server.answer(0);
    await draft.flush();
  });

  test("the quiet period's timer doesn't send it again", async () => {
    const server = slowServer();
    const draft = draftOn(server, 5);
    draft.change(() => tall);
    draft.leave();
    await sleep(30);
    assert.deepEqual(server.heights(), ["tall"]);
    server.answer(0);
    await draft.flush();
  });

  test("a change queued behind an unanswered save leaves without its answer", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    const queued = save(draft, medium);
    await settle();
    assert.deepEqual(server.heights(), ["tall"], "one at a time, until the page goes");

    draft.leave();
    assert.deepEqual(server.heights(), ["tall", "medium"]);

    server.answer(0);
    await settle();
    assert.deepEqual(server.heights(), ["tall", "medium"], "and doesn't follow when that comes");
    server.answerTheRest();
    await Promise.all([first, queued]);
  });

  test("only the newest of the queued changes leaves, as it holds the rest", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const saves = [save(draft, tall), save(draft, medium), save(draft, short)];
    await settle();
    draft.change(() => ({ ...tall, sorts: byName }));
    draft.leave();
    assert.deepEqual(server.sent, [
      { config: { rowHeight: "tall" } },
      { config: { rowHeight: "tall", sorts: byName } },
    ]);
    server.answer(0);
    await settle();
    assert.equal(server.sent.length, 2);
    server.answerTheRest();
    await Promise.all(saves);
  });

  test("carries what the unanswered save does: that one may not land", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    draft.change((config) => ({ ...config, sorts: byName }));
    draft.leave();
    assert.deepEqual(server.sent[1], { config: { rowHeight: "tall", sorts: byName } });

    server.refuse(0);
    server.answerTheRest();
    await first;
    assert.equal(server.stored().rowHeight, "tall");
    assert.deepEqual(server.stored().sorts, byName);
  });

  test("with nothing newer, nothing goes: the save on its way outlives the page", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    draft.leave();
    assert.deepEqual(server.heights(), ["tall"]);
    server.answer(0);
    await first;
  });

  test("a failed save doesn't leave: by now the view may store something newer", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const failed = save(draft, tall);
    await settle();
    server.refuse(0);
    await failed;
    assert.equal(draft.pending(), false);
    server.elsewhere({ rowHeight: "medium" });
    draft.leave();
    assert.equal(server.sent.length, 1);
    assert.equal(server.stored().rowHeight, "medium", "it would put back what the view replaced");
    assert.equal(draft.current().rowHeight, "tall", "the draft keeps it for the next save");
  });

  test("a failed save hands the queue on", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    const next = save(draft, medium);
    await settle();
    server.refuse(0);
    await settle();
    assert.deepEqual(server.heights(), ["tall", "medium"]);
    server.answer(1);
    await Promise.all([first, next]);
  });

  test("a save sent on leaving that failed doesn't go again on leaving", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(() => tall);
    draft.leave();
    server.refuse(0);
    await draft.flush();
    assert.equal(draft.pending(), false);
    draft.leave();
    assert.equal(server.sent.length, 1);
  });

  test("a change undone after a failed save sends nothing", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const failed = save(draft, tall);
    await settle();
    server.refuse(0);
    await failed;
    draft.change(() => short);
    draft.leave();
    await draft.flush();
    assert.equal(server.sent.length, 1);
    assert.equal(draft.pending(), false);
  });

  test("a change undone while its save is unanswered is saved too", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    draft.change(() => short);
    draft.leave();
    assert.deepEqual(server.heights(), ["tall", "short"]);
    server.answerTheRest();
    await first;
    assert.equal(server.stored().rowHeight, "short");
  });

  test("said twice, as a page says it is hidden and gone, it sends once", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    draft.change(() => medium);
    draft.leave();
    draft.leave();
    assert.deepEqual(server.heights(), ["tall", "medium"]);
    server.answerTheRest();
    await first;
  });

  test("with nothing to save it sends nothing, whatever `prepareWith` makes of the draft", () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.prepareWith((config) => ({ ...config, rowHeight: "medium" }));
    draft.leave();
    assert.deepEqual(server.sent, []);
  });

  test("an unfinished filter row sends nothing, and the draft keeps it", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(unfinished);
    draft.leave();
    await draft.flush();
    assert.deepEqual(server.sent, []);
    assert.equal(draft.current().filter.conditions.length, 1);
  });
});

describe("saves that overlap", () => {
  const leftWith: ViewConfig = { ...medium, sorts: byName };

  /** A draft with a save of `tall` unanswered, and one of `leftWith` sent on leaving past it. */
  const overtaken = async (server: Server) => {
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    draft.change(() => leftWith);
    draft.leave();
    const both = async () => {
      await first;
      await draft.flush();
    };
    return { both, draft };
  };

  test("the save sent on leaving stands, the older one landing after it", async () => {
    const server = slowServer();
    const { both } = await overtaken(server);
    server.answer(1);
    await settle();
    server.answer(0);
    await both();
    assert.equal(server.stored().rowHeight, "medium");
    assert.deepEqual(server.stored().sorts, byName);
    assert.equal(server.sent.length, 2, "and nothing needs to go again");
  });

  test("it stands too with the older one landing first", async () => {
    const server = slowServer();
    const { both } = await overtaken(server);
    server.answer(0);
    await settle();
    assert.equal(server.stored().rowHeight, "tall");
    server.answer(1);
    await both();
    assert.equal(server.stored().rowHeight, "medium");
    assert.deepEqual(server.stored().sorts, byName);
  });

  test("a change undone behind the older save stands too", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    draft.change(() => short);
    draft.leave();
    server.answer(1);
    await settle();
    server.answer(0);
    await first;
    assert.equal(server.stored().rowHeight, "short");
  });

  test("a save sent on leaving arriving after a newer one stays out", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(() => medium);
    draft.leave();
    draft.change(() => tall);
    draft.leave();
    assert.deepEqual(server.heights(), ["medium", "tall"]);
    server.answer(1);
    await settle();
    server.answer(0);
    await draft.flush();
    assert.equal(server.stored().rowHeight, "tall");
  });

  test("a save passing two names what the older ones did", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(() => ({ ...short, rowHeight: "medium" }));
    draft.leave();
    draft.change((config) => ({ ...config, sorts: byName }));
    draft.leave();
    draft.change((config) => ({ ...config, filter: openDeals }));
    draft.leave();
    assert.deepEqual(server.sent.at(-1), {
      config: { filter: openDeals, rowHeight: "medium", sorts: byName },
    });
    server.answer(2);
    await settle();
    server.answerTheRest();
    await draft.flush();
    assert.equal(server.stored().rowHeight, "medium");
    assert.deepEqual(server.stored().sorts, byName);
    assert.deepEqual(server.stored().filter, openDeals);
  });

  test("a part undone in a save on its way is named by the one that passes it", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    draft.change(() => tall);
    draft.leave();
    draft.change(() => short);
    draft.leave();
    draft.change((config) => ({ ...config, sorts: byName }));
    draft.leave();
    assert.deepEqual(server.sent.at(-1), { config: { rowHeight: "short", sorts: byName } });
    server.answer(0);
    await settle();
    server.answer(2);
    await settle();
    server.answer(1);
    await draft.flush();
    assert.equal(server.stored().rowHeight, "short", "the save that undid it never landed");
  });

  test("a newer save answered, the older one on its way no longer counts as what's sent", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    server.answer(1);
    await settle();
    draft.change(() => tall);
    draft.leave();
    assert.deepEqual(server.heights(), ["tall", "medium", "tall"]);
    server.answerTheRest();
    await both();
    assert.equal(server.stored().rowHeight, "tall");
  });

  test("however three saves land, the view ends on the draft", async () => {
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const server = slowServer();
      const draft = draftOn(server);
      const first = save(draft, { ...medium, sorts: byName });
      await settle();
      draft.change(() => ({ ...tall, filter: openDeals }));
      draft.leave();
      draft.change(() => ({ ...short, filter: openDeals }));
      draft.leave();
      for (const index of order) {
        server.answer(index);
        await settle();
      }
      await first;
      await draft.flush();
      const { filter, rowHeight, sorts } = server.stored();
      assert.deepEqual(
        { filter, rowHeight, sorts },
        {
          filter: openDeals,
          rowHeight: "short",
          sorts: [],
        },
        `landing as ${order.join(", ")}`,
      );
    }
  });

  test("the older save's answer, coming last, shows neither as read nor as what was sent", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    const changes = countChanges(draft);
    server.answer(1);
    await settle();
    server.answer(0);
    await both();
    draft.stored(server.stored());
    assert.equal(draft.current().rowHeight, "medium");
    assert.deepEqual(draft.current().sorts, byName);
    assert.equal(changes(), 0);
    await save(draft, leftWith);
    assert.equal(server.sent.length, 2, "the view stores this: there is nothing to send");
  });

  test("the older save's failure leaves the newer one standing", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    server.refuse(0);
    await settle();
    server.answerTheRest();
    await both();
    await save(draft, leftWith);
    assert.equal(server.sent.length, 2, "the view stores this: there is nothing to send");
  });

  test("the older save's failure after the newer one's answer changes nothing either", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    server.answer(1);
    await settle();
    server.refuse(0);
    await both();
    await save(draft, leftWith);
    assert.equal(server.sent.length, 2, "the view stores this: there is nothing to send");
  });

  test("a change made since is compared with the newer save, though the older one failed", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    const back = save(draft, short);
    server.refuse(0);
    await settle();
    server.answer(1);
    await settle();
    assert.deepEqual(server.sent[2], { config: { rowHeight: "short", sorts: [] } });
    server.answer(2);
    await Promise.all([back, both()]);
  });

  test("said again with nothing new, nothing goes again", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    draft.leave();
    assert.equal(server.sent.length, 2);
    server.answerTheRest();
    await both();
    assert.equal(server.sent.length, 2);
  });

  test("said again with a change, the newest save stands", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    draft.change((config) => ({ ...config, rowHeight: "extra-tall" }));
    draft.leave();
    server.answer(2);
    await settle();
    server.answerTheRest();
    await both();
    assert.equal(server.stored().rowHeight, "extra-tall");
    assert.deepEqual(server.stored().sorts, byName);
  });

  test("a save sent on leaving that failed doesn't go again", async () => {
    const server = slowServer();
    const { both } = await overtaken(server);
    server.refuse(1);
    await settle();
    server.answer(0);
    await both();
    assert.equal(server.sent.length, 2);
  });

  test("`flush` waits for it all, a change it was left with ending at the save that took it", async () => {
    const server = slowServer();
    const draft = draftOn(server);
    const first = save(draft, tall);
    await settle();
    const queued = save(draft, medium);
    await settle();
    draft.leave();
    server.answer(0);
    assert.equal(await resolved(queued), false, "the save it was queued for is unanswered");
    server.answer(1);
    await Promise.all([first, queued]);
  });

  test("a failed save sent on leaving is forgotten, as any failed save is", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    server.answer(0);
    await settle();
    server.refuse(1);
    await both();
    assert.equal(server.stored().rowHeight, "tall");
    assert.equal(draft.current().rowHeight, "medium", "the draft keeps it for the next save");

    const retry = save(draft, leftWith);
    await settle();
    assert.deepEqual(server.sent[2], { config: { rowHeight: "medium", sorts: byName } });
    server.answer(2);
    await retry;
  });

  test("a failure heard before the older save's answer is compared with that answer", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    server.refuse(1);
    await settle();
    server.answer(0);
    await both();
    assert.equal(draft.current().rowHeight, "medium");

    const undone = save(draft, short);
    await settle();
    assert.deepEqual(server.heights(), ["tall", "medium", "short"], "the view stores tall now");
    server.answer(2);
    await undone;
  });

  test("when both fail, the next draft is compared with what the view stored before them", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    server.refuse(0);
    server.refuse(1);
    await both();

    await save(draft, short);
    assert.equal(server.sent.length, 2, "the view still stores this");
    const retry = save(draft, tall);
    await settle();
    assert.deepEqual(server.sent[2], { config: { rowHeight: "tall" } });
    server.answer(2);
    await retry;
  });

  test("saves go one at a time again, after both", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    const next = save(draft, tall);
    await settle();
    assert.equal(server.sent.length, 2, "it waits for the older one");
    server.answer(0);
    await settle();
    assert.equal(server.sent.length, 2, "and for the one sent on leaving");
    server.answer(1);
    await settle();
    assert.deepEqual(server.sent[2], { config: { rowHeight: "tall", sorts: [] } });
    server.answer(2);
    await Promise.all([next, both()]);
  });

  test("the one sent on leaving answering first, the next still waits for the older one", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    const next = save(draft, tall);
    server.answer(1);
    await settle();
    assert.equal(server.sent.length, 2);
    server.answer(0);
    await settle();
    assert.equal(server.sent.length, 3);
    server.answer(2);
    await Promise.all([next, both()]);
  });

  test("what the view stores waits for both, then shows what changed elsewhere", async () => {
    const server = slowServer();
    const { both, draft } = await overtaken(server);
    draft.stored(server.elsewhere({ filter: openDeals }));
    assert.deepEqual(draft.current().filter, short.filter);
    server.answer(0);
    await settle();
    assert.deepEqual(draft.current().filter, short.filter);
    server.answer(1);
    await both();
    assert.deepEqual(draft.current().filter, openDeals);
    assert.equal(draft.current().rowHeight, "medium");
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
