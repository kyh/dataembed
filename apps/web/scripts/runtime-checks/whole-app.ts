import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { get } from "node:http";
import { text } from "node:stream/consumers";

import {
  APP_ENTRY_PATH,
  objectSettingsHref,
  pluginSettingsHref,
  SETTINGS_SECTIONS,
  settingsHref,
  workspaceOfPath,
} from "@repo/contract/workspace/workspace-paths";
import type { Page } from "playwright";

import type { Person } from "../mcp-e2e/people";
import { browserFetch } from "../mcp-e2e/people";
import type { Check, Run } from "./harness";
import {
  absent,
  assertNoSidewaysScroll,
  DESKTOP,
  gone,
  gridRowId,
  open,
  PHONE,
  reload,
  serverHtml,
  shown,
  visit,
} from "./harness";
import { doneCustomizing, sectionAction, startCustomizing } from "./layouts";

const PUBLIC_PAGES = [
  "/",
  "/about",
  "/contact",
  "/docs",
  "/privacy",
  "/terms",
  "/workspaces",
  "/workspaces/new",
];

const pagesOf = (slug: string) => [
  `/${slug}`,
  `/${slug}/objects/companies`,
  `/${slug}/objects/people`,
  `/${slug}/objects/deals`,
  ...SETTINGS_SECTIONS.map(({ section }) => settingsHref(slug, section)),
  objectSettingsHref(slug, "companies"),
  pluginSettingsHref(slug, "web-search"),
];

export const mobile: Check = {
  id: 13,
  run: async (run) => {
    const { slug } = run.shared;
    const { page } = await open(run, run.owner, `/${slug}/objects/companies`);
    const globex = await gridRowId(page, "Globex");
    const record = `/${slug}/objects/companies/${globex}`;
    await visit(run, page, record);
    await startCustomizing(page);
    await sectionAction(page, "Related records", "Move to Record tabs");
    await doneCustomizing(page);

    await page.setViewportSize(PHONE);
    await reload(page);
    await absent(page.getByRole("button", { exact: true, name: "Customize" }));

    const recordSidebar = page.getByRole("main").locator("aside");
    const tabs = page.getByRole("main").getByRole("tablist");
    const recordSidebarBox = await recordSidebar.boundingBox();
    const tabsBox = await tabs.boundingBox();
    assert.ok(recordSidebarBox && tabsBox, "the record sidebar and the tabs show");
    assert.ok(
      recordSidebarBox.y + recordSidebarBox.height <= tabsBox.y,
      "the record sidebar sits above the tabs",
    );
    const overflow = await tabs.evaluate((element) => getComputedStyle(element).overflowX);
    assert.equal(overflow, "auto", "the tabs scroll");
    await assertNoSidewaysScroll(page);

    const chip = page.getByText("Just me");
    await shown(chip);
    await page.getByRole("button", { exact: true, name: "Reset" }).click();
    await gone(chip);
    await shown(page.getByRole("main").locator("aside").getByRole("heading", { name: "Deals" }));

    for (const path of pagesOf(slug)) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await visit(run, page, path);
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assertNoSidewaysScroll(page);
    }

    await page.setViewportSize(DESKTOP);
  },
  title: "Mobile (390px)",
};

interface GatedControl {
  html: string;
  name: string;
  shows: (page: Page) => Promise<boolean>;
}

const buttonNamed = (name: string) => (page: Page) =>
  page.getByRole("button", { exact: true, name }).first().isVisible();

const GATED_ON_HOME: readonly GatedControl[] = [
  { html: ">Customize</button>", name: "Customize", shows: buttonNamed("Customize") },
  {
    html: "Connect your database",
    name: "the setup steps of Get started",
    shows: (page) => page.getByText("Connect your database", { exact: true }).isVisible(),
  },
];

const assertGatedControls = async (run: Run, person: Person) => {
  const path = `/${run.shared.slug}`;
  const { close, page } = await open(run, person, path);

  for (const request of ["first", "second"]) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    const html = await serverHtml(person, path);

    for (const control of GATED_ON_HOME) {
      assert.equal(
        html.includes(control.html),
        // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
        await control.shows(page),
        `${control.name} renders on the server as on the page (${person.email}, ${request} request)`,
      );
    }

    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await reload(page);
  }

  await close();
};

const sidebarIcon = (html: string, href: string) => {
  const link = html.indexOf(`href="${href}"`);
  assert.notEqual(link, -1, `the server renders the sidebar's link to ${href}`);
  const end = html.indexOf("</a>", link);

  return html.slice(link, end);
};

const requestTwice = async (run: Run, person: Person, paths: Set<string>) => {
  const { close, page } = await open(run, person, `/${run.shared.slug}`);

  for (const path of paths) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await visit(run, page, path);
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await reload(page);
  }

  await close();
};

const htmlWithHost = async (origin: string, path: string, host: string) => {
  const response = Promise.withResolvers<IncomingMessage>();
  get(`${origin}${path}`, { headers: { host } }, response.resolve).on("error", response.reject);

  return await text(await response.promise);
};

const assertLandingNamesDeployment = async (run: Run) => {
  const html = await serverHtml(run.owner, "/");
  assert.ok(html.includes(`${run.origin}/api/mcp`), "the MCP command names this deployment");

  const spoofed = await htmlWithHost(run.origin, "/", "evil.example");
  assert.ok(!spoofed.includes("evil.example/api/mcp"), "a Host a client claims isn't repeated");
  assert.ok(spoofed.includes(`${run.origin}/api/mcp`), "the command still names this deployment");
};

const assertEntryRedirects = async (person: Person) => {
  const answer = await browserFetch(person, APP_ENTRY_PATH);
  assert.equal(answer.status, 307, `${APP_ENTRY_PATH} redirects (${person.email})`);
  const to = new URL(answer.headers.get("location") ?? "", person.origin).pathname;
  assert.notEqual(workspaceOfPath(to), null, `${APP_ENTRY_PATH} leads to a workspace, not ${to}`);
};

const assertTitledByWhatTheyShow = async (run: Run) => {
  const { slug } = run.shared;
  const { close, page } = await open(run, run.owner, `/${slug}/objects/companies`);
  const globex = await gridRowId(page, "Globex");
  await close();

  const titles = [
    { path: `/${slug}/objects/companies`, title: "Companies" },
    { path: `/${slug}/objects/companies/${globex}`, title: "Globex" },
    { path: objectSettingsHref(slug, "companies"), title: "Companies settings" },
    { path: pluginSettingsHref(slug, "web-search"), title: "Web search plugin" },
  ];

  for (const { path, title } of titles) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    const html = await serverHtml(run.owner, path);
    assert.ok(html.includes(`<title>${title} | Dataembed</title>`), `${path} is titled ${title}`);
  }
};

export const consoleIconsHydration: Check = {
  id: 14,
  run: async (run) => {
    const { slug } = run.shared;
    const html = await serverHtml(run.owner, `/${slug}`);

    for (const object of ["companies", "people", "deals"]) {
      const icon = sidebarIcon(html, `/${slug}/objects/${object}`);
      assert.match(icon, /<svg[^>]*>.*<path d="/su, `${object}'s icon is an SVG path`);
    }

    await assertLandingNamesDeployment(run);
    await assertEntryRedirects(run.owner);
    await assertEntryRedirects(run.member);
    await assertTitledByWhatTheyShow(run);

    await assertGatedControls(run, run.owner);
    await assertGatedControls(run, run.member);

    const everyPage = new Set([...PUBLIC_PAGES, ...pagesOf(slug), ...run.visited]);
    await Promise.all([
      requestTwice(run, run.owner, everyPage),
      requestTwice(run, run.member, everyPage),
    ]);
  },
  title: "Console, icons and hydration",
};
