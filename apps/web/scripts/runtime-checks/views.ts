/** Views: the board, group-by, the board plugin's switch, personal views and view order. */
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { Locator, Page } from "playwright";

import { rpc } from "../mcp-e2e/people";
import type { Check } from "./harness";
import {
  absent,
  assertNoSidewaysScroll,
  drag,
  eventually,
  focused,
  gone,
  open,
  ownWorkspace,
  PHONE,
  reload,
  serverHtml,
  settled,
  shown,
  toast,
  visit,
} from "./harness";

const EVERY_COLUMN = { height: 800, width: 2300 };
const KEY_LANDS_MS = 2000;
/** Enough for a page without the board's code to hydrate as far as it can. */
const HYDRATES_MS = 500;

const CHUNKS = "**/_next/static/chunks/**";
/** Text only the board's code has, which finds its chunk in a build and in `next dev`. */
const BOARD_CODE = "Hide empty columns";

const GLOBEX = "Globex pilot (sample)";
const ACME = "Acme annual plan (sample)";

const tabsOf = (page: Page, plural = "Deals") =>
  page.getByRole("tablist", { name: `${plural} views` }).getByRole("tab");

const tabNames = async (page: Page, plural = "Deals") => {
  const tabs = await tabsOf(page, plural).allInnerTexts();
  return tabs.map((tab) => tab.trim());
};

const openTab = async (page: Page, name: string) => {
  await tabsOf(page).filter({ hasText: name }).click();
  await settled(page);
};

/** A board's column, as its cards' list: its accessible name starts with the column's label. */
const column = (page: Page, label: string) =>
  page.getByRole("list", { name: new RegExp(`^${label}, `, "u") });

export const card = (scope: Page | Locator, title: string) =>
  scope.getByRole("button", { exact: true, name: `Move ${title}` });

/** Does `steps`, then waits for the view's save: the page saves a pause after the last change. */
export const viewSaved = async (page: Page, steps: () => Promise<void>) => {
  const saved = page.waitForResponse(
    (response) => response.url().endsWith("/api/orpc/views/update") && response.ok(),
  );
  await steps();
  await saved;
  await settled(page);
};

/**
 * Reloads the board and answers for its code only after the page could have hydrated without it:
 * the tabs are the view type's `Header`, so the server's HTML has to stay until that code is here.
 */
const reloadWithBoardCodeHeld = async (page: Page) => {
  const tabs = await tabNames(page);
  const answer = Promise.withResolvers<null>();
  let asked = false;
  await page.route(CHUNKS, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(BOARD_CODE)) {
      asked = true;
      await answer.promise;
    }
    await route.fulfill({ body, response });
  });
  try {
    await page.reload({ waitUntil: "commit" });
    await eventually(() => Promise.resolve(assert.ok(asked, "the page asks for the board's code")));
    await shown(column(page, "Won"));
    await setTimeout(HYDRATES_MS, 0);
    assert.deepEqual(await tabNames(page), tabs, "the tabs stay while the board's code loads");
    assert.ok(await column(page, "Won").isVisible(), "and so does the server's board");
  } finally {
    answer.resolve(null);
    // The route's end sends on what it holds and refuses a later `fulfill`: a throw no check would
    // catch. `wait` can't prevent it, as the first handler to finish ends the route for the others.
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
  await shown(card(page, GLOBEX));
  await settled(page);
};

export const board: Check = {
  id: 4,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Board");
    const path = `/${slug}/objects/deals`;
    const { close, page } = await open(run, run.owner, path);
    assert.deepEqual(await tabNames(page), ["All deals", "Pipeline"], "the template's views");

    await openTab(page, "Pipeline");
    await shown(card(page, GLOBEX));
    assert.equal(
      await page.getByRole("button", { name: /^Move .* \(sample\)$/u }).count(),
      3,
      "the board shows the 3 sample deals",
    );

    // Wide enough for every column: a drag near the edge scrolls the board under the pointer.
    await page.setViewportSize(EVERY_COLUMN);
    await drag(page, card(page, GLOBEX), column(page, "Won"));
    await shown(card(column(page, "Won"), GLOBEX));
    await reload(page);
    await shown(card(column(page, "Won"), GLOBEX));
    await reloadWithBoardCodeHeld(page);

    await page.getByRole("link", { exact: true, name: GLOBEX }).click();
    await page.waitForURL(new RegExp(`/${slug}/objects/deals/`, "u"));
    const stage = page.locator("dl > div").filter({ hasText: "Stage" });
    await shown(stage.getByText("Won"));
    await page.goBack();
    await settled(page);

    await openTab(page, "Pipeline");
    await card(page, ACME).focus();
    await page.keyboard.press("Space");
    const announced = page.locator('[id^="DndLiveRegion"]');
    await shown(announced.filter({ hasText: ACME }));
    // dnd-kit listens for keys a timer after the drag starts, and a busy page runs input first.
    await eventually(async () => {
      await page.keyboard.press("ArrowRight");
      const over = announced.filter({ hasText: `${ACME} is over Won` });
      await over.waitFor({ timeout: KEY_LANDS_MS });
    });
    await page.keyboard.press("Space");
    await shown(announced.filter({ hasText: `Moved ${ACME} to Won` }));
    await shown(card(column(page, "Won"), ACME));
    await settled(page);

    await page.setViewportSize(PHONE);
    await reload(page);
    await column(page, "Won").scrollIntoViewIfNeeded();
    await shown(card(page, ACME));
    await page.getByRole("button", { exact: true, name: `${ACME} options` }).click();
    await page.getByRole("menuitem", { exact: true, name: "Move to" }).click();
    await page.getByRole("menuitem", { exact: true, name: "Qualified" }).click();
    await column(page, "Qualified").scrollIntoViewIfNeeded();
    await shown(card(column(page, "Qualified"), ACME));
    await assertNoSidewaysScroll(page);

    await page.setViewportSize(EVERY_COLUMN);
    await reload(page);

    const menuOf = page.getByRole("button", { exact: true, name: `${ACME} options` });
    await menuOf.focus();
    await page.keyboard.press("Enter");
    await focused(page.getByRole("menuitem", { exact: true, name: "Move to" }));
    await page.keyboard.press("ArrowRight");
    await focused(page.getByRole("menuitem", { exact: true, name: "Lead" }));
    await page.keyboard.press("Enter");
    await shown(card(column(page, "Lead"), ACME));
    await focused(menuOf);
    await settled(page);

    await viewSaved(page, async () => {
      await page.getByRole("switch", { name: "Hide empty columns" }).click();
      await gone(column(page, "Qualified"));
    });
    await page.getByRole("link", { exact: true, name: ACME }).click();
    await page.waitForURL(new RegExp(`/${slug}/objects/deals/`, "u"));
    const saved = page.waitForResponse(
      (response) => response.url().endsWith("/api/orpc/records/update") && response.ok(),
    );
    await page.locator("dl > div").filter({ hasText: "Stage" }).getByRole("button").click();
    await page.getByRole("menuitemradio", { exact: true, name: "Qualified" }).click();
    await saved;
    await page.goBack();
    await shown(card(column(page, "Qualified"), ACME));
    await viewSaved(page, async () => {
      await page.getByRole("switch", { name: "Hide empty columns" }).click();
    });

    await close();
  },
  title: "Board",
};

const STAGE_GONE = "This board's group-by field is gone.";
const BOARD_OFF = "Board views are turned off, so this board shows as a table.";

const SELECT_FIELD = "Phase";

export const groupByAndPlugin: Check = {
  id: 5,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Group by");
    const path = `/${slug}/objects/deals`;
    const { close, page } = await open(run, run.owner, path);

    await page.getByRole("button", { exact: true, name: "New view" }).click();
    await page.getByRole("menuitem", { exact: true, name: "Board" }).click();
    const dialog = page.getByRole("dialog", { name: "New board" });
    await dialog.getByRole("combobox", { name: "Group by" }).click();
    await shown(page.getByRole("option", { exact: true, name: "Stage" }));
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { exact: true, name: "Cancel" }).click();
    await gone(dialog);

    await openTab(page, "Pipeline");
    const pipeline = page.url();
    await shown(card(page, GLOBEX));

    await visit(run, page, `/${slug}/settings/objects/deals`);
    await page.getByRole("button", { exact: true, name: "Hide Stage" }).click();
    await shown(page.getByRole("button", { exact: true, name: "Show Stage" }));
    await page.goto(pipeline);
    await settled(page);
    await shown(card(page, GLOBEX));
    await absent(page.getByText(STAGE_GONE));
    await shown(page.getByRole("combobox", { name: "Group by" }).getByText("Group by: Stage"));

    await visit(run, page, `/${slug}/settings/objects/deals`);
    await page.getByRole("button", { exact: true, name: "Delete Stage" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /^Delete/u })
      .click();
    await shown(toast(page, "Deleted Stage"));

    await page.goto(pipeline);
    await settled(page);
    await shown(page.getByText(STAGE_GONE));
    await shown(page.getByText("Add a select field to group by."));
    await shown(page.getByRole("grid"));

    await visit(run, page, `/${slug}/settings/objects/deals`);
    await page.getByRole("button", { exact: true, name: "Add field" }).click();
    await page.getByRole("button", { name: /^Select /u }).click();
    await page.getByLabel("Name", { exact: true }).fill(SELECT_FIELD);
    await page.getByRole("button", { name: "Add option" }).click();
    await page.getByPlaceholder("Option name").last().fill("Early");
    await page.getByRole("button", { name: "Add option" }).click();
    await page.getByPlaceholder("Option name").last().fill("Lost");
    await page.getByRole("button", { exact: true, name: "Create field" }).click();
    await shown(page.getByRole("button", { exact: true, name: `Delete ${SELECT_FIELD}` }));

    await page.goto(pipeline);
    await settled(page);
    await shown(page.getByText(STAGE_GONE));
    await viewSaved(page, async () => {
      await page.getByRole("combobox", { name: "Group by" }).click();
      await page.getByRole("option", { exact: true, name: SELECT_FIELD }).click();
      await shown(column(page, "Early"));
    });
    await gone(page.getByText(STAGE_GONE));

    await reload(page);
    await shown(column(page, "Early"));

    const off = await rpc(
      run.owner,
      "plugins/setEnabled",
      { enabled: false, pluginId: "kanban" },
      slug,
    );
    assert.equal(off.status, 200, "Board views turned off");

    const { pathname, search } = new URL(pipeline);
    const html = await serverHtml(run.owner, `${pathname}${search}`);
    assert.ok(html.includes(BOARD_OFF), "the server renders the table and its notice");

    await reload(page);
    await shown(page.getByText(BOARD_OFF));
    await shown(page.getByRole("link", { exact: true, name: "Turn on" }));
    await shown(page.getByRole("grid"));

    const on = await rpc(
      run.owner,
      "plugins/setEnabled",
      { enabled: true, pluginId: "kanban" },
      slug,
    );
    assert.equal(on.status, 200, "Board views turned back on");
    await reload(page);
    await shown(column(page, "Early"));

    await viewSaved(page, async () => {
      await page.getByRole("button", { exact: true, name: "Columns" }).click();
      await page.getByRole("menuitemcheckbox", { exact: true, name: "Lost" }).click();
      await page.keyboard.press("Escape");
      await gone(column(page, "Lost"));
    });
    await reload(page);
    await shown(column(page, "Early"));
    assert.equal(await column(page, "Lost").count(), 0, "Lost stays hidden after a reload");
    await close();
  },
  title: "Group-by and the plugin switch",
};

const PERSONAL = "Mine only";

export const personalViewsAndOrder: Check = {
  id: 6,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Personal views");
    const path = `/${slug}/objects/deals`;
    const owner = await open(run, run.owner, path);
    const { page } = owner;
    const member = await open(run, run.member, path);

    await page.getByRole("button", { exact: true, name: "New view" }).click();
    await page.getByRole("menuitem", { exact: true, name: "Board" }).click();
    const dialog = page.getByRole("dialog", { name: "New board" });
    await dialog.getByLabel("Name", { exact: true }).fill(PERSONAL);
    await dialog.getByRole("combobox", { name: "Group by" }).click();
    await page.getByRole("option", { exact: true, name: "Stage" }).click();
    await dialog.getByRole("button", { exact: true, name: "Just me" }).click();
    await dialog.getByRole("button", { exact: true, name: "Create board" }).click();
    await gone(dialog);
    await shown(tabsOf(page).filter({ hasText: PERSONAL }));
    await settled(page);

    await reload(member.page);
    assert.deepEqual(await tabNames(member.page), ["All deals", "Pipeline"], "hidden from others");

    await page.getByRole("button", { exact: true, name: `${PERSONAL} view options` }).click();
    await page.getByRole("menuitem", { exact: true, name: "Share with everyone" }).click();
    await gone(page.getByLabel("Only you see this view"));
    await settled(page);
    await reload(member.page);
    assert.deepEqual(
      await tabNames(member.page),
      ["All deals", "Pipeline", PERSONAL],
      "shared with everyone",
    );

    await tabsOf(page).filter({ hasText: "Pipeline" }).hover();
    await drag(
      page,
      page.getByRole("button", { exact: true, name: "Reorder Pipeline" }),
      tabsOf(page).filter({ hasText: "All deals" }),
    );
    await eventually(async () => {
      assert.deepEqual(await tabNames(page), ["Pipeline", "All deals", PERSONAL], "dragged");
    });
    await reload(page);
    assert.deepEqual(await tabNames(page), ["Pipeline", "All deals", PERSONAL], "after a reload");
    await reload(member.page);
    assert.deepEqual(
      await tabNames(member.page),
      ["Pipeline", "All deals", PERSONAL],
      "for others",
    );

    await openTab(page, PERSONAL);
    await page.getByRole("button", { exact: true, name: `${PERSONAL} view options` }).focus();
    await page.keyboard.press("Enter");
    const leftItem = page.getByRole("menuitem", { exact: true, name: "Move left" });
    await shown(leftItem);
    await eventually(async () => {
      if (!(await leftItem.evaluate((item) => item === document.activeElement))) {
        await page.keyboard.press("ArrowDown");
        throw new Error("Move left isn't focused yet");
      }
    });
    await page.keyboard.press("Enter");
    await eventually(async () => {
      assert.deepEqual(await tabNames(page), ["Pipeline", PERSONAL, "All deals"], "moved left");
    });
    await reload(page);
    assert.deepEqual(await tabNames(page), ["Pipeline", PERSONAL, "All deals"], "after a reload");
    await reload(member.page);
    assert.deepEqual(
      await tabNames(member.page),
      ["Pipeline", PERSONAL, "All deals"],
      "for others",
    );

    // A member's reload while a tab is being dragged and dropped reads the list mid-write.
    await tabsOf(page).filter({ hasText: "All deals" }).hover();
    const reloading = reload(member.page);
    await drag(
      page,
      page.getByRole("button", { exact: true, name: "Reorder All deals" }),
      tabsOf(page).filter({ hasText: "Pipeline" }),
    );
    await reloading;
    const afterDrag = await tabNames(member.page);
    assert.equal(afterDrag.length, 3, "the member's reload lists every tab");
    await settled(page);
    await reload(member.page);
    assert.deepEqual(await tabNames(member.page), await tabNames(page), "the same order for both");

    await member.close();
    await owner.close();
  },
  title: "Personal views and view order",
};
