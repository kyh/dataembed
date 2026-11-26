import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import { alterSample } from "@repo/service/testing/sample-schema";
import type { Browser, BrowserContext, ConsoleMessage, Locator, Page, Request } from "playwright";

import type { ViewerPlace } from "../mcp-e2e/browser";
import { browserFor } from "../mcp-e2e/browser";
import type { Person } from "../mcp-e2e/people";
import { api, browserFetch, giveSample, join } from "../mcp-e2e/people";

const ACTION_TIMEOUT_MS = 30_000;
const EVENTUALLY_TIMEOUT_MS = 30_000;
const STAYS_ABSENT_MS = 500;
const NETWORK_QUIET_MS = 500;

/** The sample's Globex, in `companies`. */
export const GLOBEX_ID = "10000000-0000-4000-8000-000000000002";

export const DESKTOP = { height: 800, width: 1280 };
export const PHONE = { height: 844, width: 390 };

export interface Workspace {
  id: string;
  slug: string;
}

export interface ConsoleProblem {
  check: string;
  text: string;
  url: string;
}

export interface Run {
  atEnd: (() => Promise<void>)[];
  browser: Browser;
  /** The check running now, which console problems are charged to. */
  check: string;
  member: Person;
  /** What `next dev` and `next start` do differently: production refuses TLS Off. */
  mode: "development" | "production";
  /** The server's first operator, while sign-up is invite-only (`OPERATOR_EMAILS`); else null. */
  operator: Person | null;
  origin: string;
  owner: Person;
  problems: ConsoleProblem[];
  /** The workspace sign-up made, shared by the checks that leave it as they found it. */
  shared: Workspace;
  /** The browsers the running check opened: closed when it ends, whatever happened. */
  sessions: Session[];
  /** Paths the checks opened, which the console check requests again. */
  visited: Set<string>;
}

export interface Check {
  id: number;
  run: (run: Run) => Promise<void>;
  title: string;
}

const isProblem = (message: ConsoleMessage) =>
  message.type() === "error" || (message.type() === "warning" && /hydrat/iu.test(message.text()));

const watch = (run: Run, context: BrowserContext) => {
  context.on("console", (message) => {
    if (isProblem(message)) {
      run.problems.push({
        check: run.check,
        text: message.text(),
        url: message.location().url || (message.page()?.url() ?? ""),
      });
    }
  });
  context.on("weberror", (error) => {
    run.problems.push({
      check: run.check,
      text: error.error().message,
      url: error.page()?.url() ?? "",
    });
  });
};

export const problemLine = ({ text, url }: ConsoleProblem) => `${url}: ${text}`;

/** For a check that makes the page log on purpose: removes those problems, returning how many. */
export const takeExpected = (run: Run, pattern: RegExp) => {
  const expected = run.problems.filter(
    (problem) => problem.check === run.check && pattern.test(problemLine(problem)),
  );

  run.problems.splice(
    0,
    run.problems.length,
    ...run.problems.filter((problem) => !expected.includes(problem)),
  );

  return expected.length;
};

export const eventually = async (
  assertion: () => Promise<void> | void,
  timeout = EVENTUALLY_TIMEOUT_MS,
) => {
  const deadline = Date.now() + timeout;

  const attempt = async () => {
    try {
      await assertion();

      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
    }

    await setTimeout(200, 0);
    await attempt();
  };

  await attempt();
};

const STREAMS = new Set(["/api/orpc/threads/events"]);

const inFlight = new WeakMap<Page, Set<Request>>();

const watchRequests = (page: Page) => {
  const requests = new Set<Request>();
  inFlight.set(page, requests);
  page.on("request", (request) => {
    if (!STREAMS.has(new URL(request.url()).pathname)) {
      requests.add(request);
    }
  });
  page.on("requestfinished", (request) => requests.delete(request));
  page.on("requestfailed", (request) => requests.delete(request));
  page.on("domcontentloaded", () => {
    requests.clear();
  });
};

/**
 * Not `networkidle`: it fires once per load, so it says nothing of a call made since, and a
 * stream held open from the first load means it never fires at all.
 */
export const settled = async (page: Page) => {
  await page.waitForLoadState("load");
  await eventually(async () => {
    await setTimeout(NETWORK_QUIET_MS, 0);
    assert.equal(inFlight.get(page)?.size, 0, "the page's requests are done");
  });
};

export interface Session {
  close: () => Promise<void>;
  context: BrowserContext;
  page: Page;
}

export const visit = async (run: Run, page: Page, path: string) => {
  await page.goto(path);
  await settled(page);
  run.visited.add(path);
};

export const open: (
  run: Run,
  person: Person,
  path: string,
  viewport?: typeof DESKTOP,
  place?: ViewerPlace,
) => Promise<Session> = async (
  run: Run,
  person: Person,
  path: string,
  viewport = DESKTOP,
  place?: ViewerPlace,
) => {
  const context = await browserFor(run.browser, person, place);
  context.setDefaultTimeout(ACTION_TIMEOUT_MS);
  watch(run, context);
  const page = await context.newPage();
  watchRequests(page);
  await page.setViewportSize(viewport);

  const session: Session = {
    close: async () => {
      await context.close();
    },
    context,
    page,
  };

  run.sessions.push(session);
  await visit(run, page, path);

  return session;
};

/** Once settled, so it can't cut off a call already made. */
export const reload = async (page: Page) => {
  await settled(page);
  await page.reload();
  await settled(page);
};

export const shown = async (locator: Locator, timeout = ACTION_TIMEOUT_MS) => {
  await locator.first().waitFor({ timeout });
};

/** A menu takes focus just after showing; a key pressed before then lands on what had it. */
export const focused = async (locator: Locator) => {
  await eventually(async () => {
    assert.equal(
      await locator.evaluate((element) => element === document.activeElement),
      true,
      `${locator.toString()} has focus`,
    );
  });
};

export const gone = async (locator: Locator) => {
  await eventually(async () => {
    assert.equal(
      await locator.filter({ visible: true }).count(),
      0,
      `${locator.toString()} still shows`,
    );
  });
};

export const absent = async (locator: Locator) => {
  assert.equal(await locator.filter({ visible: true }).count(), 0, `${locator.toString()} shows`);
};

export const toast = (page: Page, text: string | RegExp) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });

export const assertNoSidewaysScroll = async (page: Page) => {
  const { client, scroll } = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  assert.ok(scroll <= client, `${page.url()} scrolls sideways: ${scroll}px in ${client}px`);
};

/** Asserts that what the locator matches doesn't appear: a key press may take a moment to act. */
export const staysAbsent = async (locator: Locator) => {
  await setTimeout(STAYS_ABSENT_MS, 0);
  await absent(locator);
};

export const drag = async (page: Page, from: Locator, to: Locator) => {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  assert.ok(start && end, "both ends of the drag show");
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 10, start.y + start.height / 2, { steps: 4 });
  await page.mouse.move(end.x + end.width / 2, end.y + Math.min(end.height / 2, 24), { steps: 12 });
  await page.mouse.move(end.x + end.width / 2, end.y + Math.min(end.height / 2, 24) + 2, {
    steps: 2,
  });
  await page.mouse.up();
};

/** A record page's row for the field labelled `label`. */
export const fieldRow = (page: Page, label: string) =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

export const gridRowId = async (page: Page, row: string) => {
  const name = page.getByRole("gridcell").filter({ hasText: row }).first();
  const rowId = await name.getAttribute("data-row-id");
  assert.ok(rowId !== null && rowId !== "", `the grid has a row ${row}`);

  return rowId;
};

/** What the server sends for `path`, without the comments React puts between text nodes. */
export const serverHtml = async (person: Person, path: string) => {
  const answer = await browserFetch(person, path);
  assert.equal(answer.status, 200, `${path} answers`);
  const html = await answer.text();

  return html.replaceAll("<!-- -->", "");
};

/** Runs `sql` on the sample and syncs it, as a person changing their database would. */
export const changeSample = async (person: Person, workspace: Workspace, sql: string) => {
  await alterSample(workspace.id, sql);
  await api(person).dataSources.sync({ dataSource: "Sales sample", workspace: workspace.slug });
};

/**
 * For a check that changes what others read. New workspaces are limited to 10 an hour per person,
 * so a check one person drives makes its own as the member (`owner`), sparing the owner's limit.
 */
export const ownWorkspace: (run: Run, name: string, owner?: Person) => Promise<Workspace> = async (
  run: Run,
  name: string,
  owner = run.owner,
) => {
  const { workspace } = await api(owner).workspaces.create({ name });
  await giveSample(owner, workspace.slug);
  await join(owner, owner === run.owner ? run.member : run.owner, workspace.slug);

  return workspace;
};
