/** Open pages taking what changes elsewhere: a view, a board, and a record page under a run. */
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { run as runTable } from "@repo/db/drizzle-schema";
import type { Page } from "playwright";
import { z } from "zod";

import type { Person } from "../mcp-e2e/people";
import { rpcOk } from "../mcp-e2e/people";
import type { Check } from "./harness";
import { eventually, gone, open, ownWorkspace, shown, toast } from "./harness";
import { card, viewSaved } from "./views";

const ACME = "Acme annual plan (sample)";
const GLOBEX = "Globex pilot (sample)";
const INITECH = "Initech expansion (sample)";

/** Past the 30 s a read stays fresh (`query-client.ts`). */
const STALE_MS = 31_000;
/** What a page's save or a run's last refresh gets to land, and how long nothing should follow. */
const LANDS_MS = 3000;
const QUIET_MS = 5000;

const RECORD_READ = "/api/orpc/records/get";
const RECORD_EVENTS = "**/api/orpc/records/events";
const RUN_TITLE = "Runtime fill";
const RUN_LEASE_MS = 600_000;

const dealsOf = z.object({
  attributes: z.array(
    z.object({
      config: z.object({
        options: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
      }),
      id: z.string(),
      slug: z.string(),
    }),
  ),
  object: z.object({ id: z.string() }),
  views: z.array(
    z.object({
      config: z.object({
        filter: z.unknown(),
        options: z.record(z.string(), z.unknown()),
        rowHeight: z.string(),
      }),
      id: z.string(),
      objectId: z.string(),
      type: z.string(),
    }),
  ),
});

const boardOptionsOf = z.object({
  hiddenGroups: z.array(z.string()),
  hideEmptyGroups: z.boolean(),
});

const rowsOf = z.object({ rows: z.array(z.object({ id: z.string() })) });

const wireOf = z.object({ json: z.looseObject({ saveTurn: z.unknown() }) });

const readDeals = (person: Person, slug: string) =>
  rpcOk(person, "objects/get", { object: "deals" }, dealsOf, slug);

/** The deals view of `type` the template made. */
const dealsView = async (person: Person, slug: string, type: string) => {
  const deals = await readDeals(person, slug);
  const view = deals.views.find((candidate) => candidate.type === type);
  assert.ok(view, `the template made a ${type} view of deals`);
  return { deals, view };
};

/** A view's config as stored now. */
const storedConfig = async (person: Person, slug: string, id: string) => {
  const { views } = await readDeals(person, slug);
  const view = views.find((candidate) => candidate.id === id);
  assert.ok(view, "the view is still there");
  return view.config;
};

/** A change from outside the page: the copilot's, an agent's, a teammate's. */
const changeView = (person: Person, slug: string, id: string, change: JsonObject) =>
  rpcOk(person, "views/update", { ...change, object: "deals", view: id }, z.unknown(), slug);

/** What the page sends to save its view from now on, each save's turn aside. */
const savesOf = (page: Page) => {
  const saves: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/orpc/views/update")) {
      const { saveTurn: _turn, ...save } = wireOf.parse(request.postDataJSON()).json;
      saves.push(save);
    }
  });
  return saves;
};

/** The person comes back to the window: what went stale is read again. */
const windowRefocused = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

const rowNames = async (page: Page) => {
  const rows = await page.getByRole("row").allInnerTexts();
  return rows
    .flatMap((row) => row.split("\n").find((part) => part.includes("(sample)")) ?? [])
    .toSorted();
};

const rowsAre = (page: Page, expected: readonly string[], what: string) =>
  eventually(async () => {
    assert.deepEqual(await rowNames(page), expected, what);
  });

const pickRowHeight = async (page: Page, height: string) => {
  await page.getByRole("combobox", { name: "Row height" }).click();
  await page.getByRole("option", { exact: true, name: height }).click();
};

export const openViewTakesChanges: Check = {
  id: 17,
  run: async (run) => {
    const person = run.member;
    const { slug } = await ownWorkspace(run, "Open view", person);
    const { deals, view } = await dealsView(person, slug, "table");
    const name = deals.attributes.find((attribute) => attribute.slug === "name");
    assert.ok(name, "deals have a name");
    const filterFor = (value: string) => ({
      conditions: [{ attributeId: name.id, operator: "iLike", value }],
      join: "and",
    });
    const outside = (value: string) =>
      changeView(person, slug, view.id, { config: { filter: filterFor(value) } });
    const stored = () => storedConfig(person, slug, view.id);
    const saveOf = (rowHeight: string) => ({
      config: { rowHeight },
      object: view.objectId,
      view: view.id,
    });

    const { page } = await open(run, person, `/${slug}/objects/deals?view=${view.id}`);
    const saves = savesOf(page);
    await rowsAre(page, [ACME, GLOBEX, INITECH], "the view starts with every deal");

    await outside("Globex");
    await setTimeout(STALE_MS, 0);
    await windowRefocused(page);
    await rowsAre(page, [GLOBEX], "the open view takes the outside filter");
    assert.deepEqual(saves, [], "taking it saves nothing");

    await viewSaved(page, () => pickRowHeight(page, "Tall"));
    assert.deepEqual(saves, [saveOf("tall")], "a local tweak names only what it changed");
    const tweaked = await stored();
    assert.deepEqual(tweaked.filter, filterFor("Globex"), "the outside filter stays stored");
    assert.equal(tweaked.rowHeight, "tall");
    await rowsAre(page, [GLOBEX], "and stays shown");

    await outside("Acme");
    await viewSaved(page, () => pickRowHeight(page, "Medium"));
    assert.deepEqual(saves.at(-1), saveOf("medium"));
    const unread = await stored();
    assert.deepEqual(
      unread.filter,
      filterFor("Acme"),
      "a save leaves a change the page hasn't read",
    );
    assert.equal(unread.rowHeight, "medium");
    await rowsAre(page, [ACME], "and its answer brings that change");

    await outside("Initech");
    await setTimeout(STALE_MS, 0);
    await viewSaved(page, async () => {
      await pickRowHeight(page, "Tall");
      await windowRefocused(page);
    });
    assert.deepEqual(saves.at(-1), saveOf("tall"));
    const waited = await stored();
    assert.deepEqual(waited.filter, filterFor("Initech"), "a read under a waiting change");
    assert.equal(waited.rowHeight, "tall");
    await rowsAre(page, [INITECH], "shows both once the change is saved");

    const { length } = saves;
    await setTimeout(LANDS_MS, 0);
    assert.equal(saves.length, length, "nothing saves by itself afterwards");
    await rowsAre(page, [INITECH], "and the rows stay");
  },
  title: "An open view takes outside changes",
};

export const openBoardTakesChanges: Check = {
  id: 18,
  run: async (run) => {
    const person = run.member;
    const { slug } = await ownWorkspace(run, "Open board", person);
    const { deals, view } = await dealsView(person, slug, "kanban/board");
    const stage = deals.attributes.find((attribute) => attribute.slug === "stage");
    const won = stage?.config.options?.find((option) => option.label === "Won");
    assert.ok(won, "deals have a Won stage");

    const { page } = await open(run, person, `/${slug}/objects/deals?view=${view.id}`);
    const saves = savesOf(page);
    await shown(card(page, INITECH));

    await changeView(person, slug, view.id, { options: { hiddenGroups: [won.value] } });
    await setTimeout(STALE_MS, 0);
    await windowRefocused(page);
    await gone(card(page, INITECH));
    assert.deepEqual(saves, [], "taking it saves nothing");

    await viewSaved(page, async () => {
      await page.getByRole("switch", { name: "Hide empty columns" }).click();
    });
    assert.deepEqual(
      saves,
      [{ object: view.objectId, options: { hideEmptyGroups: true }, view: view.id }],
      "a local tweak names only what it changed",
    );
    const { options } = await storedConfig(person, slug, view.id);
    const board = boardOptionsOf.parse(options["kanban/board"]);
    assert.deepEqual(board.hiddenGroups, [won.value], "the outside change stays stored");
    assert.equal(board.hideEmptyGroups, true);
  },
  title: "An open board takes outside changes",
};

export const recordFollowsRun: Check = {
  id: 19,
  run: async (run) => {
    const person = run.member;
    const { id: organizationId, slug } = await ownWorkspace(run, "Open record", person);
    run.atEnd.push(() => db.$client.end());
    const { object } = await readDeals(person, slug);
    const { rows } = await rpcOk(person, "records/list", { object: "deals" }, rowsOf, slug);
    const [record] = rows;
    assert.ok(record, "the template's deals");
    const { page } = await open(run, person, `/${slug}/objects/deals/${record.id}`);

    // No action runs without a model here, so the run is written where the engine would write it.
    const [started] = await db
      .insert(runTable)
      .values({
        actionId: "fill",
        jobId: "runtime-check",
        leaseUntil: new Date(Date.now() + RUN_LEASE_MS),
        objectId: object.id,
        organizationId,
        pluginId: "ai-enrich",
        progress: { done: 0, label: null, total: 2 },
        startedAt: new Date(),
        startedBy: { id: "runtime-check", name: "Runtime check", type: "user" },
        status: "running",
        title: RUN_TITLE,
      })
      .returning({ id: runTable.id });
    assert.ok(started, "the run is written");
    const moveRun = (change: Partial<typeof runTable.$inferInsert>) =>
      db.update(runTable).set(change).where(eq(runTable.id, started.id));

    await page.waitForResponse(async (response) => {
      if (!response.url().endsWith("/api/orpc/runs/list")) {
        return false;
      }
      const answer = await response.text();
      return answer.includes(started.id);
    });

    const written = `Filled by a run ${Date.now()}`;
    await rpcOk(
      person,
      "records/update",
      { object: "deals", recordId: record.id, values: { name: written } },
      z.unknown(),
      slug,
    );
    const eventsRead = page.waitForRequest(RECORD_EVENTS);
    await moveRun({ progress: { done: 1, label: null, total: 2 } });
    await shown(page.getByText(written));
    await eventsRead;

    await moveRun({
      finishedAt: new Date(),
      leaseUntil: null,
      progress: { done: 2, label: null, total: 2 },
      status: "completed",
    });
    await shown(toast(page, `${RUN_TITLE} finished`));

    await setTimeout(LANDS_MS, 0);
    const reads: string[] = [];
    page.on("request", (request) => {
      reads.push(request.url());
    });
    await setTimeout(QUIET_MS, 0);
    assert.ok(!reads.some((url) => url.endsWith(RECORD_READ)), "no refresh once nothing moves");
  },
  title: "A record page follows a run",
};
