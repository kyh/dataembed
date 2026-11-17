/** What holds across the app: the phone layout, and what the server renders against the page. */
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

    const aside = page.getByRole("main").locator("aside");
    const tabs = page.getByRole("main").getByRole("tablist");
    const asideBox = await aside.boundingBox();
    const tabsBox = await tabs.boundingBox();
    assert.ok(asideBox && tabsBox, "the aside and the tabs show");
    assert.ok(asideBox.y + asideBox.height <= tabsBox.y, "the aside sits above the tabs");
    const overflow = await tabs.evaluate((element) => getComputedStyle(element).overflowX);
    assert.equal(overflow, "auto", "the tabs scroll");
    await assertNoSidewaysScroll(page);

    const chip = page.getByText("Just me");
    await shown(chip);
    await page.getByRole("button", { exact: true, name: "Reset" }).click();
    await gone(chip);
    await shown(page.getByRole("main").locator("aside").getByRole("heading", { name: "Deals" }));

    for (const path of pagesOf(slug)) {
      await visit(run, page, path);
      await assertNoSidewaysScroll(page);
    }
    await page.setViewportSize(DESKTOP);
  },
  title: "Mobile (390px)",
};

/** A control that hangs on the viewer's role, as the server's HTML and the page each name it. */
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
    const html = await serverHtml(person, path);
    for (const control of GATED_ON_HOME) {
      assert.equal(
        html.includes(control.html),
        await control.shows(page),
        `${control.name} renders on the server as on the page (${person.email}, ${request} request)`,
      );
    }
    await reload(page);
  }
  await close();
};

/** The icon of an object's sidebar link, in the server's HTML: its link's first `<svg>`. */
const sidebarIcon = (html: string, href: string) => {
  const link = html.indexOf(`href="${href}"`);
  assert.notEqual(link, -1, `the server renders the sidebar's link to ${href}`);
  const end = html.indexOf("</a>", link);
  return html.slice(link, end);
};

/** Each of `paths` as a first and as a second request: the console check reads what they log. */
const requestTwice = async (run: Run, person: Person, paths: Set<string>) => {
  const { close, page } = await open(run, person, `/${run.shared.slug}`);
  for (const path of paths) {
    await visit(run, page, path);
    await reload(page);
  }
  await close();
};

/** What `path` answers a client claiming `host`: `fetch` silently sends the real Host instead. */
const htmlWithHost = async (origin: string, path: string, host: string) => {
  const response = Promise.withResolvers<IncomingMessage>();
  get(`${origin}${path}`, { headers: { host } }, response.resolve).on("error", response.reject);
  return await text(await response.promise);
};

/** The landing page's MCP command names this deployment, whatever Host a client claims. */
const assertLandingNamesDeployment = async (run: Run) => {
  const html = await serverHtml(run.owner, "/");
  assert.ok(html.includes(`${run.origin}/api/mcp`), "the MCP command names this deployment");

  const spoofed = await htmlWithHost(run.origin, "/", "evil.example");
  assert.ok(!spoofed.includes("evil.example/api/mcp"), "a Host a client claims isn't repeated");
  assert.ok(spoofed.includes(`${run.origin}/api/mcp`), "the command still names this deployment");
};

/** The app's entry answers before any page renders: a 307 straight to a workspace of theirs. */
const assertEntryRedirects = async (person: Person) => {
  const answer = await browserFetch(person, APP_ENTRY_PATH);
  assert.equal(answer.status, 307, `${APP_ENTRY_PATH} redirects (${person.email})`);
  const to = new URL(answer.headers.get("location") ?? "", person.origin).pathname;
  assert.notEqual(workspaceOfPath(to), null, `${APP_ENTRY_PATH} leads to a workspace, not ${to}`);
};

/** A page of one object, record or plugin is titled by it, so its tabs and history tell apart. */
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
