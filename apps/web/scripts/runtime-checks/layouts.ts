/** Customizing pages: the record page, home and the sidebar, and two tabs saving the same layer. */
import assert from "node:assert/strict";

import type { Page } from "playwright";

import type { Check } from "./harness";
import {
  absent,
  drag,
  eventually,
  expectingFailures,
  gone,
  gridRowId,
  open,
  ownWorkspace,
  reload,
  settled,
  shown,
  staysAbsent,
  visit,
} from "./harness";

const CONFLICT = "This layout changed meanwhile: check it and save again.";
const UPDATE = "/api/orpc/layouts/update";

const toolbarOf = (page: Page) => page.getByRole("toolbar", { name: /^Customize /u });

export const startCustomizing = async (page: Page, button = "Customize") => {
  await page.getByRole("button", { exact: true, name: button }).click();
  await shown(toolbarOf(page));
};

const forEveryone = async (page: Page) => {
  await page
    .getByRole("group", { name: "Apply to" })
    .getByRole("button", { exact: true, name: "Everyone" })
    .click();
};

export const sectionAction = async (page: Page, title: string, action: string) => {
  await page.getByRole("button", { exact: true, name: `${title} options` }).click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
};

export const saveLayout = async (page: Page) => {
  await toolbarOf(page).getByRole("button", { exact: true, name: "Save" }).click();
  await gone(toolbarOf(page));
  await settled(page);
};

const tabNames = async (page: Page) => {
  const tabs = await page.getByRole("main").getByRole("tab").allInnerTexts();
  return tabs.map((tab) => tab.trim());
};

const aside = (page: Page) => page.getByRole("main").locator("aside");

/** The company page's related records, in the aside: a group per object that links to it. */
const relatedInAside = (page: Page) =>
  aside(page).getByRole("heading", { exact: true, level: 3, name: "Deals" });

const fieldInAside = (page: Page, label: string) =>
  aside(page).locator("dt").getByText(label, { exact: true });

const assertDefaultRecordPage = async (page: Page) => {
  await eventually(async () => {
    assert.deepEqual(await tabNames(page), ["Activity"], "Activity is the one tab");
  });
  await shown(fieldInAside(page, "Domain"));
  await shown(relatedInAside(page));
  const fields = await aside(page).locator("dl").boundingBox();
  const related = await relatedInAside(page).boundingBox();
  assert.ok(fields && related, "the aside shows both sections");
  assert.ok(fields.y < related.y, "Fields come before Related records");
};

const assertMyRecordPage = async (page: Page) => {
  await eventually(async () => {
    assert.deepEqual(await tabNames(page), ["Related records"], "Related is the one tab");
  });
  await gone(relatedInAside(page));
  await gone(fieldInAside(page, "Domain"));
  await shown(fieldInAside(page, "Industry"));
};

const dragHandle = (page: Page, title: string) =>
  page.getByRole("button", { exact: true, name: `Drag ${title}` });

const handleNames = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("button", { name: /^Drag /u })
    .evaluateAll((handles) => handles.map((handle) => handle.getAttribute("aria-label")));

export const recordPage: Check = {
  id: 8,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Record page");
    const owner = await open(run, run.owner, `/${slug}/objects/companies`);
    const globex = await gridRowId(owner.page, "Globex");
    const path = `/${slug}/objects/companies/${globex}`;

    const { page } = owner;
    await visit(run, page, path);
    await assertDefaultRecordPage(page);

    await startCustomizing(page);
    await drag(page, dragHandle(page, "Related records"), dragHandle(page, "Fields"));
    await eventually(async () => {
      assert.deepEqual(await handleNames(page), [
        "Drag Related records",
        "Drag Fields",
        "Drag Activity",
      ]);
    });
    // Not straight after the drag: dnd-kit swallows clicks, an Enter's too, just after a drop.
    await sectionAction(page, "Activity", "Hide");
    // A drag stays in its slot: the menu is what moves a section to another.
    const relatedMenu = page.getByRole("button", { exact: true, name: "Related records options" });
    await relatedMenu.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { exact: true, name: "Move to tabs" }).focus();
    await page.keyboard.press("Enter");
    await eventually(async () => {
      assert.equal(
        await relatedMenu.evaluate((menu) => menu === document.activeElement),
        true,
        "focus follows the section Move to moved",
      );
    });
    await sectionAction(page, "Fields", "Configure…");
    const sheet = page.getByRole("dialog", { name: "Configure Fields" });
    await sheet.getByRole("checkbox", { name: "Domain" }).click();
    await sheet.getByRole("button", { exact: true, name: "Apply" }).click();
    await gone(sheet);
    await saveLayout(page);
    await assertMyRecordPage(page);
    await reload(page);
    await assertMyRecordPage(page);

    const member = await open(run, run.member, path);
    await assertDefaultRecordPage(member.page);

    const chip = page.getByText("Customized for you");
    await shown(chip);
    await page.getByRole("button", { exact: true, name: "Reset" }).click();
    await gone(chip);
    await assertDefaultRecordPage(page);

    await startCustomizing(page);
    await forEveryone(page);
    await sectionAction(page, "Related records", "Move to tabs");
    await saveLayout(page);
    await startCustomizing(page);
    await forEveryone(page);
    await sectionAction(page, "Activity", "Hide");
    await saveLayout(page);
    await reload(member.page);
    await eventually(async () => {
      assert.deepEqual(await tabNames(member.page), ["Related records"], "everyone's change shows");
    });

    await startCustomizing(page);
    await forEveryone(page);
    await toolbarOf(page).getByRole("button", { exact: true, name: "History" }).click();
    const history = page.getByRole("dialog", { name: "History" });
    await shown(history.getByText("Hide Activity"));
    await shown(history.getByText("Version 2"));
    await history.getByRole("button", { exact: true, name: "Restore" }).click();
    await shown(history.getByText("Restored version 1"));
    await page.keyboard.press("Escape");
    await gone(history);
    await toolbarOf(page).getByRole("button", { exact: true, name: "Cancel" }).click();
    await gone(toolbarOf(page));
    await reload(member.page);
    await eventually(async () => {
      assert.deepEqual(
        await tabNames(member.page),
        ["Activity", "Related records"],
        "the restored version shows",
      );
    });
    await reload(page);
    await eventually(async () => {
      assert.deepEqual(await tabNames(page), ["Activity", "Related records"]);
    });
  },
  title: "Record-page customization",
};

const homeSections = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("region")
    .evaluateAll((regions) => regions.map((region) => region.getAttribute("aria-label")));

const assertHomeSections = async (page: Page, sections: string[]) => {
  await eventually(async () => {
    assert.deepEqual(await homeSections(page), sections);
  });
};

const homeObjects = async (page: Page) => {
  const region = page.getByRole("main").getByRole("region", { name: "Objects" });
  const links = await region.getByRole("link").allInnerTexts();
  return links.map((link) => link.split("\n")[0]);
};

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

/** The sidebar's objects: the links to `/objects/…`, in order. */
const sidebarObjects = (page: Page) =>
  nav(page)
    .getByRole("link")
    .evaluateAll((links) =>
      links
        .filter((link) => link.getAttribute("href")?.includes("/objects/"))
        .map((link) => link.textContent.trim()),
    );

export const homeAndSidebar: Check = {
  id: 9,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Home");
    const { page } = await open(run, run.owner, `/${slug}`);
    await assertHomeSections(page, ["Objects", "Get started", "Recent activity"]);

    await startCustomizing(page);
    await sectionAction(page, "Get started", "Hide");
    await saveLayout(page);
    await assertHomeSections(page, ["Objects", "Recent activity"]);
    await reload(page);
    await assertHomeSections(page, ["Objects", "Recent activity"]);

    await startCustomizing(page);
    await forEveryone(page);
    await sectionAction(page, "Recent activity", "Move up");
    await sectionAction(page, "Recent activity", "Move up");
    await saveLayout(page);
    await assertHomeSections(page, ["Recent activity", "Objects"]);
    const member = await open(run, run.member, `/${slug}`);
    await assertHomeSections(member.page, ["Recent activity", "Objects", "Get started"]);

    await visit(run, page, `/${slug}/settings/objects`);
    await page.getByRole("button", { exact: true, name: "Move Deals up" }).click();
    await eventually(async () => {
      assert.deepEqual(await sidebarObjects(page), ["Companies", "Deals", "People"]);
    });
    await visit(run, page, `/${slug}`);
    assert.deepEqual(await homeObjects(page), ["Companies", "Deals", "People"], "home follows");

    const toggle = page.getByRole("button", { name: /^(?:Open|Close) Copilot/u });
    await shown(toggle);
    await startCustomizing(page, "Customize sidebar");
    await sectionAction(page, "Settings", "Hide");
    await sectionAction(page, "Objects", "Configure…");
    const sheet = page.getByRole("dialog", { name: "Configure Objects" });
    await sheet.getByRole("checkbox", { name: "Deals" }).click();
    await sheet.getByRole("button", { exact: true, name: "Apply" }).click();
    await gone(sheet);
    await page.getByRole("switch", { name: "Show side panel" }).click();
    await saveLayout(page);

    await gone(nav(page).getByText("Settings", { exact: true }));
    await gone(nav(page).getByRole("link", { name: "Deals" }));
    await gone(toggle);
    await reload(page);
    await gone(toggle);
    await absent(nav(page).getByRole("link", { name: "Deals" }));
    await page.keyboard.press("Meta+J");
    await staysAbsent(page.locator("[data-side-panel]"));

    await page.getByRole("button", { name: /Olive Owner/u }).click();
    await page.getByRole("menuitem", { exact: true, name: "Settings" }).click();
    await page.waitForURL(new RegExp(`/${slug}/settings`, "u"));
    await settled(page);
  },
  title: "Home and sidebar",
};

export const conflict: Check = {
  id: 10,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Conflict");
    const first = await open(run, run.owner, `/${slug}`);
    const second = await open(run, run.owner, `/${slug}`);

    await startCustomizing(first.page);
    await sectionAction(first.page, "Get started", "Hide");
    await startCustomizing(second.page);
    await sectionAction(second.page, "Recent activity", "Hide");

    await saveLayout(first.page);
    await expectingFailures(run, [{ path: UPDATE, status: 409 }], async () => {
      await toolbarOf(second.page).getByRole("button", { exact: true, name: "Save" }).click();
      await shown(second.page.getByText(CONFLICT));
    });

    const hidden = (title: string) =>
      second.page
        .locator('[data-slot="sortable-item"]')
        .filter({ hasText: title })
        .getByText("Hidden", { exact: true });
    await shown(hidden("Get started"));
    await shown(hidden("Recent activity"));
    await saveLayout(second.page);
    await assertHomeSections(second.page, ["Objects"]);
    await reload(first.page);
    await assertHomeSections(first.page, ["Objects"]);
  },
  title: "Conflict",
};

export const editModeAcrossPages: Check = {
  id: 15,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Edit mode", run.member);
    const { page } = await open(run, run.member, `/${slug}`);
    await assertHomeSections(page, ["Objects", "Get started", "Recent activity"]);
    const customizeSidebar = page.getByRole("button", { exact: true, name: "Customize sidebar" });
    const homeToolbar = page.getByRole("toolbar", { name: "Customize home page" });
    const sidebarToolbar = page.getByRole("toolbar", { name: "Customize sidebar" });
    const save = (toolbar: typeof homeToolbar) =>
      toolbar.getByRole("button", { exact: true, name: "Save" });
    const leaveHome = async () => {
      await nav(page).getByRole("link", { name: "Companies" }).click();
      await page.waitForURL(new RegExp(`/${slug}/objects/companies`, "u"));
      await settled(page);
    };

    await startCustomizing(page);
    await sectionAction(page, "Get started", "Hide");
    await leaveHome();
    await eventually(async () => {
      assert.equal(await customizeSidebar.isEnabled(), true, "a hidden page holds nothing");
    });

    await page.goBack();
    await shown(save(homeToolbar));
    await eventually(async () => {
      assert.equal(await customizeSidebar.isDisabled(), true, "the page holds edit mode again");
    });

    await leaveHome();
    await startCustomizing(page, "Customize sidebar");
    await page.goBack();
    await shown(homeToolbar.getByText("Finish customizing the other layout"));
    await absent(save(homeToolbar));
    await shown(save(sidebarToolbar));

    await page.keyboard.press("Escape");
    await gone(sidebarToolbar);
    await staysAbsent(page.getByRole("alertdialog"));
    await shown(save(homeToolbar));
    await homeToolbar.getByRole("button", { exact: true, name: "Cancel" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
    await gone(homeToolbar);
  },
  title: "Edit mode across pages",
};

export const cancelledConflict: Check = {
  id: 16,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Cancelled conflict", run.member);
    const first = await open(run, run.member, `/${slug}`);
    const second = await open(run, run.member, `/${slug}`);

    await startCustomizing(first.page);
    await sectionAction(first.page, "Get started", "Hide");
    await startCustomizing(second.page);
    await sectionAction(second.page, "Recent activity", "Hide");
    await saveLayout(first.page);
    await expectingFailures(run, [{ path: UPDATE, status: 409 }], async () => {
      await toolbarOf(second.page).getByRole("button", { exact: true, name: "Save" }).click();
      await shown(second.page.getByText(CONFLICT));
    });

    await toolbarOf(second.page).getByRole("button", { exact: true, name: "Cancel" }).click();
    await second.page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
    await gone(toolbarOf(second.page));
    await startCustomizing(second.page);
    await staysAbsent(second.page.getByText(CONFLICT));
  },
  title: "A cancelled conflict",
};
