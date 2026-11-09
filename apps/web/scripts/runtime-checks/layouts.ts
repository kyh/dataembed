/** Customizing pages: the record page, home and the sidebar, for oneself and for everyone. */
import assert from "node:assert/strict";

import type { Page } from "playwright";

import type { Check } from "./harness";
import {
  absent,
  drag,
  eventually,
  focused,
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

const toolbarOf = (page: Page) => page.getByRole("toolbar", { name: /^Customize /u });

export const startCustomizing = async (page: Page, button = "Customize") => {
  await page.getByRole("button", { exact: true, name: button }).click();
  await shown(toolbarOf(page));
};

/** Makes the viewer's own changes to the page everyone's. */
const saveForEveryone = async (page: Page) => {
  await toolbarOf(page).getByRole("button", { exact: true, name: "Save for everyone" }).click();
  await settled(page);
};

export const sectionAction = async (page: Page, title: string, action: string) => {
  await page.getByRole("button", { exact: true, name: `${title} options` }).click();
  await page.getByRole("menuitem", { exact: true, name: action }).click();
};

/** Leaves edit mode once its changes, saved as they are made, have landed. */
export const doneCustomizing = async (page: Page) => {
  await settled(page);
  await toolbarOf(page).getByRole("button", { exact: true, name: "Done" }).click();
  await gone(toolbarOf(page));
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
    await focused(relatedMenu);
    await sectionAction(page, "Fields", "Configure…");
    const sheet = page.getByRole("dialog", { name: "Configure Fields" });
    await sheet.getByRole("checkbox", { name: "Domain" }).click();
    await sheet.getByRole("button", { exact: true, name: "Apply" }).click();
    await gone(sheet);
    await doneCustomizing(page);
    await assertMyRecordPage(page);
    await reload(page);
    await assertMyRecordPage(page);

    const member = await open(run, run.member, path);
    await assertDefaultRecordPage(member.page);

    const chip = page.getByText("Just me");
    await shown(chip);
    await page.getByRole("button", { exact: true, name: "Reset" }).click();
    await gone(chip);
    await assertDefaultRecordPage(page);

    await startCustomizing(page);
    await sectionAction(page, "Related records", "Move to tabs");
    await sectionAction(page, "Activity", "Hide");
    await saveForEveryone(page);
    await doneCustomizing(page);
    await gone(chip);
    await reload(member.page);
    await eventually(async () => {
      assert.deepEqual(await tabNames(member.page), ["Related records"], "everyone's change shows");
    });

    await startCustomizing(page);
    await toolbarOf(page).getByRole("button", { exact: true, name: "Reset" }).click();
    await page.getByRole("menuitem", { exact: true, name: "Reset for everyone" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reset for everyone" }).click();
    await doneCustomizing(page);
    await reload(member.page);
    await assertDefaultRecordPage(member.page);
    await reload(page);
    await assertDefaultRecordPage(page);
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

/** The home page's objects, in order. */
export const homeObjects = async (page: Page) => {
  const region = page.getByRole("main").getByRole("region", { name: "Objects" });
  const links = await region.getByRole("link").allInnerTexts();
  return links.map((link) => link.split("\n")[0]);
};

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

/** The sidebar's objects: the links to `/objects/…`, in order. */
export const sidebarObjects = (page: Page) =>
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
    await sectionAction(page, "Recent activity", "Move up");
    await sectionAction(page, "Recent activity", "Move up");
    await saveForEveryone(page);
    await doneCustomizing(page);
    await assertHomeSections(page, ["Recent activity", "Objects", "Get started"]);
    const member = await open(run, run.member, `/${slug}`);
    await assertHomeSections(member.page, ["Recent activity", "Objects", "Get started"]);

    await startCustomizing(page);
    await sectionAction(page, "Get started", "Hide");
    await doneCustomizing(page);
    await assertHomeSections(page, ["Recent activity", "Objects"]);
    await reload(page);
    await assertHomeSections(page, ["Recent activity", "Objects"]);
    await reload(member.page);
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
    await doneCustomizing(page);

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

export const editModeAcrossPages: Check = {
  id: 15,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Edit mode", run.member);
    const { page } = await open(run, run.member, `/${slug}`);
    await assertHomeSections(page, ["Objects", "Get started", "Recent activity"]);
    const customizeSidebar = page.getByRole("button", { exact: true, name: "Customize sidebar" });
    const homeToolbar = page.getByRole("toolbar", { name: "Customize home page" });
    const sidebarToolbar = page.getByRole("toolbar", { name: "Customize sidebar" });
    const reset = (toolbar: typeof homeToolbar) =>
      toolbar.getByRole("button", { exact: true, name: "Reset" });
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
    await shown(reset(homeToolbar));
    await eventually(async () => {
      assert.equal(await customizeSidebar.isDisabled(), true, "the page holds edit mode again");
    });

    await leaveHome();
    await startCustomizing(page, "Customize sidebar");
    await page.goBack();
    await shown(homeToolbar.getByText("Finish customizing the other layout"));
    await absent(reset(homeToolbar));
    await shown(reset(sidebarToolbar));

    await page.keyboard.press("Escape");
    await gone(sidebarToolbar);
    await staysAbsent(page.getByRole("alertdialog"));
    await shown(reset(homeToolbar));
    await homeToolbar.getByRole("button", { exact: true, name: "Done" }).click();
    await gone(homeToolbar);
    await staysAbsent(page.getByRole("alertdialog"));
  },
  title: "Edit mode across pages",
};
