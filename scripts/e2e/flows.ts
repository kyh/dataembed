import { execFileSync } from "node:child_process";
import path from "node:path";

import type { Page } from "playwright-core";
import { z } from "zod";

import { connectAgent } from "../../apps/web/scripts/smoke/agent.ts";
import type { Person } from "../../apps/web/scripts/smoke/people.ts";
import { api, browserFetch } from "../../apps/web/scripts/smoke/people.ts";
import type { SurfaceName } from "./surfaces.ts";

/** The account `pnpm db:seed` makes, whose workspace has the Power projects demo. */
export const SEEDED_EMAIL = "dev@dataembed.local";

interface FlowContext {
  readonly page: Page;
  readonly baseUrl: string;
  readonly person: Person;
  readonly slug: string;
  readonly stamp: string;
  readonly tidy: (undo: () => Promise<void>) => void;
}

/** One feature an agent can reach directly, and the words on screen that show it worked. */
export interface Flow {
  readonly summary: string;
  readonly surface: SurfaceName;
  readonly route: string;
  readonly files: readonly string[];
  readonly signsInItself: boolean;
  readonly run: (context: FlowContext) => Promise<readonly string[]>;
}

const SIGN_IN_CODE = path.join(import.meta.dirname, "../sign-in-code.ts");

const SEEN_WITHIN_MS = 15_000;

const see = async (page: Page, text: string) => {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: SEEN_WITHIN_MS });

  return text;
};

const CONTROLS_HYDRATED = `(() => {
  const controls = [...document.querySelectorAll("button, input")];

  return controls.length > 0 && controls.every((control) =>
    Object.keys(control).some((key) => key.startsWith("__reactProps$")));
})()`;

const openHydrated = async (page: Page, url: string) => {
  await page.goto(url);
  await page.waitForFunction(CONTROLS_HYDRATED, undefined, { timeout: SEEN_WITHIN_MS });
};

const APP = "apps/web/src/app/(app)/[workspace]";

const keyTokenSchema = z.object({ apiKey: z.object({ id: z.string() }), token: z.string() });

const newProject = async (
  { person, slug, tidy }: Pick<FlowContext, "person" | "slug" | "tidy">,
  values: Record<string, string>,
) => {
  const {
    records: [record],
  } = await api(person).records.create({
    object: "projects",
    records: [{ values: { capacity_mw: "300", stage: "planned", technology: "solar", ...values } }],
    workspace: slug,
  });

  if (record === undefined) {
    throw new Error("records.create answered no record");
  }

  tidy(async () => {
    await api(person).records.delete({
      object: "projects",
      recordIds: [record.id],
      workspace: slug,
    });
  });

  return record.id;
};

/** Every flow `pnpm e2e` can drive, by name. `pnpm e2e --list` prints this map. */
export const FLOWS = {
  "account-name": {
    files: [`${APP}/settings/account/_components/account-settings.tsx`],
    route: "/<slug>/settings/account",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      await openHydrated(page, `${baseUrl}/${slug}/settings/account`);
      const field = page.getByRole("textbox", { name: "Name" });
      const before = await field.inputValue();
      await field.fill(`E2E ${stamp}`);
      tidy(async () => {
        const response = await browserFetch(person, "/api/auth/update-user", {
          body: JSON.stringify({ name: before }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });

        if (!response.ok) {
          throw new Error(`could not restore the name "${before}": ${await response.text()}`);
        }
      });
      await page.getByRole("button", { name: "Save" }).click();

      return [await see(page, "Name saved")];
    },
    signsInItself: false,
    surface: "web",
    summary: "Change your own name from account settings",
  },
  "api-key": {
    files: [`${APP}/settings/ai/_components/create-api-key-dialog.tsx`],
    route: "/<slug>/settings/ai",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      const name = `E2E ${stamp}`;

      await openHydrated(page, `${baseUrl}/${slug}/settings/ai`);
      await page.getByRole("button", { name: "Create API key" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox", { name: "Name" }).fill(name);
      tidy(async () => {
        await api(person).apiKeys.revoke({ key: name, workspace: slug });
      });
      await dialog.getByRole("button", { name: "Create key" }).click();
      const ready = await see(page, `“${name}” is ready`);
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });

      const listed = await see(page, name);
      await page.getByText(name).first().scrollIntoViewIfNeeded();

      return [ready, listed];
    },
    signsInItself: false,
    surface: "web",
    summary: "Create an API key for an agent and see it listed",
  },
  "automation-runs": {
    files: [
      `${APP}/settings/ai/_components/automation-list.tsx`,
      `${APP}/settings/ai/_components/automation-runs-dialog.tsx`,
    ],
    route: "/<slug>/settings/ai",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      const name = `Nightly ${stamp}`;

      const { automation, hookSecret } = await api(person).automations.create({
        name,
        prompt: "Say hello.",
        trigger: { kind: "webhook" },
        workspace: slug,
      });

      tidy(async () => {
        await api(person).automations.delete({ automationId: automation.id, workspace: slug });
      });

      const woken = await fetch(`${baseUrl}/api/hooks/automations/${automation.id}`, {
        headers: { authorization: `Bearer ${hookSecret ?? ""}` },
        method: "POST",
      });

      if (woken.status !== 202) {
        throw new Error(`the webhook answered ${woken.status}`);
      }

      await openHydrated(page, `${baseUrl}/${slug}/settings/ai`);
      await page.getByRole("button", { name: `See runs of ${name}` }).click();

      return [await see(page, `Runs of “${name}”`), await see(page, "0 records changed")];
    },
    signsInItself: false,
    surface: "web",
    summary: "See an automation's runs (needs the agent: AGENT_MOCK_MODEL=true pnpm dev:web)",
  },
  "approval-allow": {
    files: [
      `${APP}/settings/ai/_components/approval-list.tsx`,
      `${APP}/settings/ai/_components/approval-card.tsx`,
      "packages/service/src/mcp/server.ts",
    ],
    route: "/<slug>/settings/ai",
    run: async (context) => {
      const { baseUrl, page, person, slug, stamp } = context;
      const label = `Agent ${stamp}`;
      const recordId = await newProject(context, { name: `Doomed ${stamp}` });

      const { apiKey, token } = keyTokenSchema.parse(
        await api(person).apiKeys.create({ name: label, scope: "write", workspace: slug }),
      );

      context.tidy(async () => {
        await api(person).apiKeys.revoke({ key: apiKey.id, workspace: slug });
      });

      const agent = await connectAgent(baseUrl, token);

      try {
        await agent.call("records_delete", { object: "projects", recordIds: [recordId] });
      } finally {
        await agent.close();
      }

      await openHydrated(page, `${baseUrl}/${slug}/settings/ai`);
      const card = page.getByRole("article").filter({ hasText: label });
      await card.getByText("Waiting").waitFor({ timeout: SEEN_WITHIN_MS });
      await card.getByRole("button", { name: "Allow once" }).click();
      await card.getByText("Allowed by").waitFor({ timeout: SEEN_WITHIN_MS });

      return [`${label}: Waiting`, `${label}: Allowed by`, await see(page, "Allowed: ")];
    },
    signsInItself: false,
    surface: "web",
    summary: "An agent's delete over MCP waits as an approval; the owner allows it and it runs",
  },
  "desktop-shell": {
    files: [
      "apps/desktop/src/main/windows.ts",
      "apps/desktop/src/preload/index.ts",
      "apps/web/src/lib/desktop-bridge.ts",
      `${APP}/settings/data-sources/_components/this-mac-bridge.tsx`,
    ],
    route: "/workspaces",
    run: async ({ baseUrl, page, slug }) => {
      await openHydrated(page, `${baseUrl}/${slug}/settings/data-sources`);

      return [
        await see(page, "Power projects demo"),
        await see(page, "Not paired: use this Mac to serve the databases only it reaches."),
      ];
    },
    signsInItself: false,
    surface: "desktop",
    summary: "The Mac app's window shows the signed-in app, and its bridge says it isn't paired",
  },
  "member-invite": {
    files: [
      `${APP}/settings/members/_components/invite-dialog.tsx`,
      `${APP}/settings/members/_components/pending-invitations.tsx`,
    ],
    route: "/<slug>/settings/members",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      const email = `invitee-${stamp}@example.com`;

      await openHydrated(page, `${baseUrl}/${slug}/settings/members`);
      await page.getByRole("button", { name: "Invite people" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox", { name: "Email" }).fill(email);
      tidy(async () => {
        await api(person).invitations.revoke({ email, workspace: slug });
      });
      await dialog.getByRole("button", { name: "Send invitation" }).click();
      const ready = await see(page, "Invitation ready");
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });
      await page
        .getByRole("region", { name: "Pending invitations" })
        .getByText(email, { exact: true })
        .waitFor({ timeout: SEEN_WITHIN_MS });

      return [ready, email];
    },
    signsInItself: false,
    surface: "web",
    summary: "Invite someone, get their link, and see the invitation waiting",
  },
  "pick-view": {
    files: [
      "apps/web/src/components/views/view-gallery.tsx",
      "apps/web/src/components/views/use-views.ts",
      "apps/web/src/components/views/view-preview.tsx",
      "apps/web/src/components/chat-bar/views-menu.tsx",
      "apps/web/src/components/app/shell-frame.ts",
    ],
    route: "/<slug>",
    run: async ({ baseUrl, page, person, slug, tidy }) => {
      const fromBar = async (name: string) => {
        await page.getByRole("button", { name: "Views and data" }).click();
        await page
          .getByRole("dialog", { name: "Views and data" })
          .getByRole("link", { name })
          .click();
      };

      const rail = page.getByRole("navigation", { name: "Rail" });

      await openHydrated(page, `${baseUrl}/${slug}`);
      await page.getByRole("link", { name: "Build board" }).click();
      const board = await see(page, "Permits pending");
      await rail.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });
      tidy(async () => {
        await api(person).layouts.update({
          ops: [{ frame: "page", op: "frame" }],
          surface: "shell",
          workspace: slug,
        });
      });
      await fromBar("SQL editor");
      const editor = await see(page, "Rows show here once a query runs.");
      await rail.waitFor({ timeout: SEEN_WITHIN_MS });
      await fromBar("All views");
      const gallery = await see(page, "Pick a view");
      await rail.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });

      return [board, editor, gallery];
    },
    signsInItself: false,
    surface: "web",
    summary: "Pick a view from Home, switch to the SQL editor from the chat bar, and come back",
  },
  "map-open-record": {
    files: [
      "plugins/core-views/src/map-view.tsx",
      "plugins/core-views/src/dots-frame.tsx",
      "packages/ui/src/components/charts/dot-field.tsx",
      "packages/ui/src/components/charts/dot-map.tsx",
    ],
    route: "/<slug>/objects/projects",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      const { view } = await api(person).views.create({
        name: `E2E ${stamp}`,
        object: "projects",
        options: { colorBy: "technology", latitude: "latitude", longitude: "longitude" },
        type: "map",
        workspace: slug,
      });

      tidy(async () => {
        await api(person).views.delete({ object: "projects", view: view.id, workspace: slug });
      });
      await openHydrated(page, `${baseUrl}/${slug}/objects/projects?view=${view.id}`);
      await page.getByRole("button", { name: /^Offshore wind/u }).click();
      const map = page.getByRole("listbox", { name: "Projects on a map" });
      await map.press("End");
      await page.getByText("Technology", { exact: true }).waitFor({ timeout: SEEN_WITHIN_MS });
      await map.press("Enter");
      await page.waitForURL(/\/objects\/projects\/[^?]+/u, { timeout: SEEN_WITHIN_MS });

      return ["Offshore wind"];
    },
    signsInItself: false,
    surface: "web",
    summary: "Pick a color out on a map, step to a dot with the keyboard and open its record",
  },
  "queue-decide": {
    files: [
      "plugins/core-views/src/queue-view.tsx",
      "plugins/core-views/src/use-queue.ts",
      "packages/ui/src/hooks/use-keys-within.ts",
    ],
    route: "/<slug>/objects/projects",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      const { view } = await api(person).views.create({
        name: `E2E ${stamp}`,
        object: "projects",
        options: { decideBy: "stage" },
        type: "queue",
        workspace: slug,
      });

      tidy(async () => {
        await api(person).views.delete({ object: "projects", view: view.id, workspace: slug });
      });
      await openHydrated(page, `${baseUrl}/${slug}/objects/projects?view=${view.id}`);
      await see(page, "1 of ");
      await page.keyboard.press("ArrowDown");

      return [await see(page, "2 of ")];
    },
    signsInItself: false,
    surface: "web",
    summary: "Open a queue and step to its next record with the keyboard",
  },
  "record-add": {
    files: [
      "apps/web/src/components/records/record-grid.tsx",
      "apps/web/src/components/records/use-record-list.ts",
    ],
    route: "/<slug>/objects/developers",
    run: async ({ baseUrl, page, person, slug, stamp, tidy }) => {
      const name = `E2E ${stamp}`;

      await openHydrated(page, `${baseUrl}/${slug}/objects/developers`);
      await page.getByRole("button", { name: "Add developer" }).click();
      const dialog = page.getByRole("dialog", { name: "New developer" });
      await dialog.getByRole("textbox", { name: "Name" }).fill(name);
      tidy(async () => {
        const { results } = await api(person).records.search({
          object: "developers",
          query: name,
          workspace: slug,
        });

        const recordIds = results.map(({ id }) => id);

        if (recordIds.length > 0) {
          await api(person).records.delete({ object: "developers", recordIds, workspace: slug });
        }
      });
      await dialog.getByRole("button", { name: "Add developer" }).click();
      await dialog.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });
      await page.getByRole("textbox", { name: "Search developers" }).fill(name);
      const others = page.getByRole("gridcell", { name: "1000 Mile Solar, LLC" });
      await others.waitFor({ state: "hidden", timeout: SEEN_WITHIN_MS });
      await page.getByRole("gridcell", { name }).waitFor({ timeout: SEEN_WITHIN_MS });

      return [name];
    },
    signsInItself: false,
    surface: "web",
    summary: "Add a developer to the customer's table and find it in the grid",
  },
  "record-edit-undo": {
    files: [
      `${APP}/_components/record-body.tsx`,
      `${APP}/_components/use-record-editor.ts`,
      "apps/web/src/components/activity/use-undo.ts",
    ],
    route: "/<slug>/objects/projects/<record id>",
    run: async (context) => {
      const { baseUrl, page, slug, stamp } = context;

      const recordId = await newProject(context, { county: "Lisbon", name: `Edited ${stamp}` });

      await openHydrated(page, `${baseUrl}/${slug}/objects/projects/${recordId}`);
      const county = page.getByRole("textbox", { name: "County" });
      await county.fill("Porto");
      await county.press("Enter");
      const saved = await see(page, "Project updated");
      await page
        .getByRole("region", { name: /^Notifications/u })
        .getByRole("button", { name: "Undo" })
        .click();
      const undone = await see(page, "undid an edit");
      const value = await county.inputValue();

      if (value !== "Lisbon") {
        throw new Error(`the undo left County at "${value}", not "Lisbon"`);
      }

      return [saved, undone, `County: ${value}`];
    },
    signsInItself: false,
    surface: "web",
    summary: "Change a record's field, undo it, and see the old value back",
  },
  "docs-from-site": {
    files: [
      "apps/web/src/components/site/site-theme.tsx",
      "apps/web/src/app/styles/globals.css",
      "apps/web/src/app/(docs)/docs/layout.tsx",
    ],
    route: "/docs",
    run: async ({ baseUrl, page }) => {
      const pageGround = async () =>
        z.string().parse(await page.evaluate("getComputedStyle(document.body).backgroundColor"));

      await page.emulateMedia({ colorScheme: "dark" });
      await openHydrated(page, `${baseUrl}/docs`);
      const dark = await pageGround();
      await openHydrated(page, baseUrl);
      const light = await pageGround();

      if (light === dark) {
        throw new Error(`the site is on the docs' dark ground, ${dark}`);
      }

      await page.getByRole("link", { exact: true, name: "Docs" }).first().click();
      await page.waitForURL(`${baseUrl}/docs`);
      const opened = await see(page, "How it fits together");
      const followed = await pageGround();

      if (followed !== dark) {
        throw new Error(`the docs opened from the site on ${followed}, not ${dark}`);
      }

      return [opened, `Dark ground: ${followed}`];
    },
    signsInItself: true,
    surface: "web",
    summary: "Open the docs from the site in dark mode: the site is light, the docs stay dark",
  },
  "sign-in": {
    files: [
      "apps/web/src/app/(auth)/_components/auth-form.tsx",
      "apps/web/src/auth/auth-answer.ts",
    ],
    route: "/auth/login",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/auth/login`);
      const email = page.getByRole("textbox", { name: "Email" });

      await email.fill("nope");
      await email.blur();
      const invalid = await see(page, "Invalid email address");
      await email.fill(SEEDED_EMAIL);
      await email.press("Enter");
      const sent = await see(page, "We sent a");

      const code = execFileSync(process.execPath, [SIGN_IN_CODE, SEEDED_EMAIL], {
        encoding: "utf-8",
      }).trim();

      const input = page.locator("input[autocomplete='one-time-code']");
      await input.fill(code === "000000" ? "111111" : "000000");
      const refused = await see(page, "That code isn't right");
      await input.fill(code);

      return [invalid, sent, refused, await see(page, "Pick a view")];
    },
    signsInItself: true,
    surface: "web",
    summary:
      "Sign in by emailed code: a bad address is corrected, a wrong code is refused in the page, the right one signs in",
  },
  "mac-download": {
    files: [
      "apps/web/src/app/(marketing)/_components/mac-download-button.tsx",
      "apps/web/src/app/(marketing)/_components/hero.tsx",
      "apps/web/src/app/(marketing)/_components/get-started.tsx",
      "apps/web/src/app/(auth)/waitlist/page.tsx",
    ],
    route: "/",
    run: async ({ baseUrl, page }) => {
      const button = page.getByRole("link", { name: "Download for Mac" }).first();

      await openHydrated(page, baseUrl);
      await button.waitFor({ timeout: SEEN_WITHIN_MS });
      const signedIn = await button.getAttribute("href");

      if (signedIn !== "/download/mac") {
        throw new Error(`signed in, the button goes to ${signedIn}, not the download`);
      }

      await page.context().clearCookies();
      await openHydrated(page, baseUrl);
      await button.click();
      await page.waitForURL(`${baseUrl}/waitlist`);

      return [await see(page, "Dataembed is invite-only for now.")];
    },
    signsInItself: false,
    surface: "web",
    summary:
      "The site's Download for Mac: the app signed in, the waitlist signed out (invite-only: the server needs OPERATOR_EMAILS set)",
  },
  "sql-query": {
    files: [`${APP}/sql/page.tsx`, "packages/service/src/sql/sql-router.ts"],
    route: "/<slug>/sql",
    run: async ({ baseUrl, page, slug, stamp }) => {
      const answer = `E2E-${stamp.toUpperCase()}`;

      await openHydrated(page, `${baseUrl}/${slug}/sql`);
      await page.getByRole("textbox", { name: "Query" }).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.insertText(`select upper('e2e-${stamp}') as said from projects limit 1`);
      await page.getByRole("button", { name: /^Run (?:Ctrl|⌘)/u }).click();
      await page.getByText(answer, { exact: true }).first().waitFor({ timeout: SEEN_WITHIN_MS });

      return [answer];
    },
    signsInItself: false,
    surface: "web",
    summary: "Run a read in the SQL console and see its row",
  },
  waitlist: {
    files: [
      "apps/web/src/app/(auth)/waitlist/page.tsx",
      "apps/web/src/components/waitlist/waitlist-form.tsx",
      "apps/web/src/app/(auth)/auth/register/page.tsx",
    ],
    route: "/waitlist",
    run: async ({ baseUrl, page, stamp }) => {
      const address = `e2e-${stamp}@example.com`;

      await openHydrated(page, `${baseUrl}/auth/register`);
      await page.getByRole("link", { name: "Join the waitlist" }).click();
      await page.waitForURL(`${baseUrl}/waitlist`);
      const opened = await see(page, "Dataembed is invite-only for now.");
      await page.getByRole("textbox", { name: "Email" }).fill(address);
      await page.getByRole("button", { name: "Join the waitlist" }).click();

      return [opened, await see(page, `We'll email ${address} once you're in.`)];
    },
    signsInItself: true,
    surface: "web",
    summary:
      "Join the waitlist from the sign-up page (invite-only: the server needs OPERATOR_EMAILS set)",
  },
} satisfies Record<string, Flow>;

export type FlowName = keyof typeof FLOWS;
