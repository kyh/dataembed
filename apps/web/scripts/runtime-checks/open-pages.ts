import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { FilterGroup } from "@repo/contract/filter/filter-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import type { UpdateViewInput } from "@repo/contract/view/view-schema";
import { viewHref } from "@repo/contract/workspace/workspace-paths";
import type { Page } from "playwright";
import { z } from "zod";

import type { Person } from "../mcp-e2e/people";
import { api } from "../mcp-e2e/people";
import type { Check } from "./harness";
import { eventually, gone, open, ownWorkspace, shown } from "./harness";
import { card, chooseRowHeight, pickRowHeight, viewSaved } from "./views";

const ACME = "Acme annual plan";
const GLOBEX = "Globex pilot";
const INITECH = "Initech expansion";
const FOLLOWED: ReadonlySet<string> = new Set([ACME, GLOBEX, INITECH]);

const STALE_MS = 31_000;
const LANDS_MS = 3000;

const boardOptionsOf = z.object({
  hiddenGroups: z.array(z.string()),
  hideEmptyGroups: z.boolean(),
});

const wireOf = z.object({ json: jsonValueSchema });

const readDeals = async (person: Person, slug: string) =>
  await api(person).objects.get({ object: "deals", workspace: slug });

const dealsView = async (person: Person, slug: string, type: string) => {
  const deals = await readDeals(person, slug);
  const view = deals.views.find((candidate) => candidate.type === type);
  assert.ok(view, `the sample made a ${type} view of deals`);

  return { deals, view };
};

const storedConfig = async (person: Person, slug: string, id: string) => {
  const { views } = await readDeals(person, slug);
  const view = views.find((candidate) => candidate.id === id);
  assert.ok(view, "the view is still there");

  return view.config;
};

const changeView = async (
  person: Person,
  slug: string,
  id: string,
  change: Pick<UpdateViewInput, "config" | "options">,
) => await api(person).views.update({ ...change, object: "deals", view: id, workspace: slug });

const savesOf = (page: Page) => {
  const saves: JsonValue[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/orpc/views/update")) {
      saves.push(wireOf.parse(request.postDataJSON()).json);
    }
  });

  return saves;
};

const windowRefocused = async (page: Page) =>
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

const rowNames = async (page: Page) => {
  const rows = await page.getByRole("row").allInnerTexts();

  return rows.flatMap((row) => row.split("\n").find((part) => FOLLOWED.has(part)) ?? []).toSorted();
};

const rowsAre = async (page: Page, expected: readonly string[], what: string) => {
  await eventually(async () => {
    assert.deepEqual(await rowNames(page), expected, what);
  });
};

export const openViewTakesChanges: Check = {
  id: 17,
  run: async (run) => {
    const person = run.member;
    const { slug } = await ownWorkspace(run, "Open view", person);
    const { deals, view } = await dealsView(person, slug, "table");
    const name = deals.fields.find((field) => field.slug === "name");
    assert.ok(name, "deals have a name");

    const filterFor = (value: string) =>
      ({
        conditions: [{ field: name.id, operator: "iLike", value }],
        join: "and",
      }) satisfies FilterGroup;

    const outside = async (value: string) =>
      await changeView(person, slug, view.id, { config: { filter: filterFor(value) } });

    const stored = async () => await storedConfig(person, slug, view.id);

    const saveOf = (rowHeight: string) => ({
      config: { rowHeight },
      object: view.objectId,
      view: view.id,
      workspace: slug,
    });

    const { page } = await open(run, person, viewHref(slug, "deals", view.id));
    await page.clock.install();
    const saves = savesOf(page);
    await rowsAre(page, [ACME, GLOBEX, INITECH], "the view starts with every deal");

    await outside("Globex");
    await page.clock.fastForward(STALE_MS);
    await windowRefocused(page);
    await rowsAre(page, [GLOBEX], "the open view takes the outside filter");
    assert.equal(saves.length, 0, "taking it saves nothing");

    await pickRowHeight(page, "Tall");
    assert.deepEqual(saves, [saveOf("tall")], "a local tweak names only what it changed");
    const tweaked = await stored();
    assert.deepEqual(tweaked.filter, filterFor("Globex"), "the outside filter stays stored");
    assert.equal(tweaked.rowHeight, "tall");
    await rowsAre(page, [GLOBEX], "and stays shown");

    await outside("Acme");
    await pickRowHeight(page, "Medium");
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
    await page.clock.fastForward(STALE_MS);
    await viewSaved(page, async () => {
      await chooseRowHeight(page, "Tall");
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
    const stage = deals.fields.find((field) => field.slug === "stage");
    const won = stage?.config.options?.find((option) => option.label === "Won");
    assert.ok(won, "deals have a Won stage");

    const { page } = await open(run, person, viewHref(slug, "deals", view.id));
    await page.clock.install();
    const saves = savesOf(page);
    await shown(card(page, INITECH));

    await changeView(person, slug, view.id, { options: { hiddenGroups: [won.value] } });
    await page.clock.fastForward(STALE_MS);
    await windowRefocused(page);
    await gone(card(page, INITECH));
    assert.equal(saves.length, 0, "taking it saves nothing");

    await viewSaved(page, async () => {
      await page.getByRole("switch", { name: "Hide empty columns" }).click();
    });
    assert.deepEqual(
      saves,
      [
        {
          object: view.objectId,
          options: { hideEmptyGroups: true },
          view: view.id,
          workspace: slug,
        },
      ],
      "a local tweak names only what it changed",
    );
    const { options } = await storedConfig(person, slug, view.id);
    const board = boardOptionsOf.parse(options["kanban/board"]);
    assert.deepEqual(board.hiddenGroups, [won.value], "the outside change stays stored");
    assert.equal(board.hideEmptyGroups, true);
  },
  title: "An open board takes outside changes",
};
