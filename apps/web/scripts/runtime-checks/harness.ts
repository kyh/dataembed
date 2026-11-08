/**
 * What every runtime check stands on: the run (one owner, one member), a workspace per check that
 * changes the workspace's shape, people's browsers, and the log of everything the console said.
 */
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import { alterSample } from "@repo/service/testing/sample-schema";
import { chromium } from "playwright";
import type {
  Browser,
  BrowserContext,
  ConsoleMessage,
  Locator,
  Page,
  Request,
  Route,
} from "playwright";
import { z } from "zod";

import type { ViewerPlace } from "../mcp-e2e/browser";
import { browserFor } from "../mcp-e2e/browser";
import type { Person } from "../mcp-e2e/people";
import { browserFetch, rpcOk } from "../mcp-e2e/people";
import { membershipOf } from "../mcp-e2e/shapes";

const ACTION_TIMEOUT_MS = 30_000;
const EVENTUALLY_TIMEOUT_MS = 30_000;
const STAYS_ABSENT_MS = 500;
/** A call goes out just after the click that makes it, not with it. */
const CALL_STARTS_MS = 100;

export const DESKTOP = { height: 800, width: 1280 };
export const PHONE = { height: 844, width: 390 };

export interface Workspace {
  id: string;
  slug: string;
}

/** Something the console said that it shouldn't have. */
export interface ConsoleProblem {
  check: string;
  text: string;
  url: string;
}

/** A failed response a check provokes on purpose (Chromium logs each one as a console error). */
interface ExpectedFailure {
  /** What the link logs in development for an answer that isn't the server's own. */
  logged?: string;
  path: string;
  status: number;
}

export interface Run {
  /** What the run undoes after its last check. */
  atEnd: (() => Promise<void>)[];
  browser: Browser;
  /** The check running now, which console problems are charged to. */
  check: string;
  /** Failed responses the running check provokes on purpose. */
  expectedFailures: ExpectedFailure[];
  member: Person;
  /** What `next dev` and `next start` do differently: production refuses TLS Off. */
  mode: "development" | "production";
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

const invitationOf = z.object({ invitation: z.object({ id: z.string() }) });

const isExpected = (run: Run, message: ConsoleMessage) => {
  const { url } = message.location();
  const text = message.text();
  return run.expectedFailures.some(
    ({ logged, path, status }) =>
      (text.startsWith("Failed to load resource") &&
        url.includes(path) &&
        text.includes(`status of ${status}`)) ||
      (logged !== undefined && text.includes(logged)),
  );
};

const isProblem = (message: ConsoleMessage) =>
  message.type() === "error" || (message.type() === "warning" && /hydrat/iu.test(message.text()));

/** Keeps what the context's pages log as errors and hydration warnings, and what they throw. */
const watch = (run: Run, context: BrowserContext) => {
  context.on("console", (message) => {
    if (isProblem(message) && !isExpected(run, message)) {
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

/** Retries `assertion` until it holds, for what the page shows some time after a click. */
export const eventually = async (
  assertion: () => Promise<void>,
  timeout = EVENTUALLY_TIMEOUT_MS,
) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      await assertion();
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await setTimeout(200, 0);
    }
  }
};

/** What each page has asked the app's API and not yet heard back on. */
const apiCalls = new WeakMap<Page, Set<Request>>();

const watchApiCalls = (page: Page) => {
  const calls = new Set<Request>();
  apiCalls.set(page, calls);
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/orpc/")) {
      calls.add(request);
    }
  });
  page.on("requestfinished", (request) => calls.delete(request));
  page.on("requestfailed", (request) => calls.delete(request));
  // A call its document took with it reports neither.
  page.on("domcontentloaded", () => calls.clear());
};

/**
 * Waits until the page's requests are done: its pickers then hold what they will, and a reload
 * can't cut off a call already made. `networkidle` fires once per load, so it says nothing of one
 * made since.
 */
export const settled = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await eventually(async () => {
    await setTimeout(CALL_STARTS_MS, 0);
    assert.equal(apiCalls.get(page)?.size, 0, "the page's API calls are done");
  });
};

export interface Session {
  close: () => Promise<void>;
  context: BrowserContext;
  page: Page;
}

/** Opens `path` in the page, as a first request. */
export const visit = async (run: Run, page: Page, path: string) => {
  await page.goto(path);
  await settled(page);
  run.visited.add(path);
};

/** A browser of `person`, at `path`, its console watched, in the `place` it names. */
export const open = async (
  run: Run,
  person: Person,
  path: string,
  viewport = DESKTOP,
  place?: ViewerPlace,
): Promise<Session> => {
  const context = await browserFor(run.browser, person, place);
  context.setDefaultTimeout(ACTION_TIMEOUT_MS);
  watch(run, context);
  const page = await context.newPage();
  watchApiCalls(page);
  await page.setViewportSize(viewport);
  const session: Session = { close: () => context.close(), context, page };
  run.sessions.push(session);
  await visit(run, page, path);
  return session;
};

/** Reloads the page, as a second request, once it can't cut off a call already made. */
export const reload = async (page: Page) => {
  await settled(page);
  await page.reload();
  await settled(page);
};

/**
 * Keeps the page's next call of `procedure` in the browser: `held` gives its route once it was
 * made, and it leaves when the route goes on, as on a network that hasn't sent it yet.
 */
export const holdCall = async (page: Page, procedure: string) => {
  const { promise: held, resolve } = Promise.withResolvers<Route>();
  await page.route(`**/api/orpc/${procedure}`, resolve, { times: 1 });
  return { held };
};

/**
 * Lets the page's next call of `procedure` reach the server and keeps the answer in the browser:
 * `held` gives what delivers it, once the server has answered.
 */
export const holdAnswer = async (page: Page, procedure: string) => {
  const { promise: held, resolve } = Promise.withResolvers<() => Promise<void>>();
  await page.route(
    `**/api/orpc/${procedure}`,
    async (route) => {
      const response = await route.fetch();
      resolve(() => route.fulfill({ response }));
    },
    { times: 1 },
  );
  return { held };
};

/**
 * Chromium as a person runs it: Playwright's own launch turns the back/forward cache off, and a page
 * left for that cache stays alive, its calls with it.
 */
export const launchWithPageCache = () =>
  chromium.launch({
    args: ["--enable-features=BackForwardCache"],
    channel: "chromium",
    ignoreDefaultArgs: ["--disable-back-forward-cache"],
  });

/** Has the page report it was hidden and came back, as a tab looked away from does. */
export const hideAndReturn = (page: Page) =>
  page.evaluate(() => {
    for (const visibilityState of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: visibilityState,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });

/** Waits for the locator's first match to show. */
export const shown = (locator: Locator) => locator.first().waitFor();

/**
 * Waits for the locator to have focus. A menu takes it just after showing, and a key pressed before
 * then lands on what had it.
 */
export const focused = async (locator: Locator) => {
  await eventually(async () => {
    assert.equal(
      await locator.evaluate((element) => element === document.activeElement),
      true,
      `${locator} has focus`,
    );
  });
};

/** Waits until nothing the locator matches shows. */
export const gone = async (locator: Locator) => {
  await eventually(async () => {
    assert.equal(await locator.filter({ visible: true }).count(), 0, `${locator} still shows`);
  });
};

/** Asserts that what the locator matches doesn't show (now, without waiting). */
export const absent = async (locator: Locator) => {
  assert.equal(await locator.filter({ visible: true }).count(), 0, `${locator} shows`);
};

/** The toast that says `text`. */
export const toast = (page: Page, text: string | RegExp) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });

/** The page scrolls sideways when its content is wider than the window. */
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

/** Drags with the mouse: pressed on `from`, moved in steps, released over `to`. */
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

/** The id of the grid's row whose name is `row`: a row's id is its record's. */
export const gridRowId = async (page: Page, row: string) => {
  const name = page.getByRole("gridcell").filter({ hasText: row }).first();
  const rowId = await name.getAttribute("data-row-id");
  assert.ok(rowId, `the grid has a row ${row}`);
  return rowId;
};

/** What the server sends for `path`, without the comments React puts between text nodes. */
export const serverHtml = async (person: Person, path: string) => {
  const answer = await browserFetch(person, path);
  assert.equal(answer.status, 200, `${path} answers`);
  const html = await answer.text();
  return html.replaceAll("<!-- -->", "");
};

/** Runs `steps` while the responses they provoke on purpose don't count as console errors. */
export const expectingFailures = async <T>(
  run: Run,
  failures: readonly ExpectedFailure[],
  steps: () => Promise<T>,
): Promise<T> => {
  run.expectedFailures.push(...failures);
  try {
    return await steps();
  } finally {
    run.expectedFailures.length = 0;
  }
};

/** `inviter` invites `person` into the workspace as `role`, and they accept. */
export const join = async (
  inviter: Person,
  person: Person,
  slug: string,
  role: "admin" | "member" = "member",
) => {
  const { invitation } = await rpcOk(
    inviter,
    "workspace/invite",
    { email: person.email, role },
    invitationOf,
    slug,
  );
  await rpcOk(person, "workspace/acceptInvitation", { id: invitation.id }, membershipOf);
};

const sampleOf = z.object({ dataSource: z.object({ sample: z.object({}).loose() }) });

/**
 * Runs `sql` on the workspace's sample and syncs it, as a person changing their database would:
 * a column it adds is a field, typed from the column.
 */
export const changeSample = async (person: Person, workspace: Workspace, sql: string) => {
  await alterSample(workspace.id, sql);
  await rpcOk(
    person,
    "dataSources/sync",
    { dataSource: "Sales sample" },
    z.unknown(),
    workspace.slug,
  );
};

/** Gives a workspace the sample database, which every check reads its records from. */
export const giveSample = (person: Person, slug: string) =>
  rpcOk(person, "dataSources/createSample", {}, sampleOf, slug);

/**
 * A workspace of its own for a check that changes what others read (each has the sample, as the
 * run's shared one does), with both of the run's people in it: the last check reads every page as
 * each. New workspaces are limited to 10 an hour per person, so a check one person drives alone
 * makes its own as the member (`owner`), leaving the owner's limit to the checks that need the
 * two roles.
 */
export const ownWorkspace = async (
  run: Run,
  name: string,
  owner = run.owner,
): Promise<Workspace> => {
  const { workspace } = await rpcOk(owner, "workspace/create", { name }, membershipOf);
  await giveSample(owner, workspace.slug);
  await join(owner, owner === run.owner ? run.member : run.owner, workspace.slug);
  return workspace;
};
