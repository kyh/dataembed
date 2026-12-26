import { execFileSync } from "node:child_process";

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

const SEEN_WITHIN_MS = 15_000;

const ASK_FOR_ONE_REQUEST = 'call records_list {"object":"requests","limit":1}';

const MOCK_ANSWER_STARTS = "You said: ";

const see = async (page: Page, text: string) => {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: SEEN_WITHIN_MS });

  return text;
};

const openHydrated = async (page: Page, url: string) => {
  await page.goto(url, { waitUntil: "networkidle" });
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
  "public-demo": {
    files: [
      "packages/service/src/demo/public-demo.ts",
      "packages/service/src/thread/visitor-threads.ts",
      "apps/web/src/auth/require-member.ts",
      `${APP}/layout.tsx`,
    ],
    route: "/demo",
    run: async ({ baseUrl, page }) => {
      const refused: string[] = [];

      page.on("response", (response) => {
        if (response.url().startsWith(`${baseUrl}/api/`) && response.status() >= 400) {
          refused.push(`${String(response.status())} ${response.url()}`);
        }
      });

      await openHydrated(page, `${baseUrl}/`);
      await page.getByRole("link", { name: "Open the live demo" }).first().click();
      const notice = await see(page, "City requests, a live demo.");
      const opened = await see(page, "Where they are");

      await page.getByRole("button", { exact: true, name: "Objects" }).click();
      await page.getByRole("link", { name: "Requests" }).click();
      const readOnly = await see(page, "Read-only");
      await page.getByRole("button", { name: "Sort" }).click();
      await page.getByRole("button", { name: "Add sort" }).click();
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: "Queue" }).click();
      const board = await see(page, "Hide empty columns");

      await page.goto(`${baseUrl}/demo`);
      await page.getByRole("button", { name: "What are the oldest open tree requests?" }).click();
      const copilot = await see(page, "Ask about these records");
      await page.getByRole("textbox", { name: "Message the copilot" }).fill(ASK_FOR_ONE_REQUEST);
      await page.getByRole("button", { exact: true, name: "Send" }).click();
      const answered = await see(page, MOCK_ANSWER_STARTS);

      await page.goto(`${baseUrl}/demo-public/settings/members`);
      const closed = await see(page, "This page doesn't exist");

      if (refused.length > 0) {
        throw new Error(`the demo asked for what a visitor may not have: ${refused.join(", ")}`);
      }

      return [notice, opened, readOnly, board, copilot, answered, closed];
    },
    signsInItself: true,
    surface: "web",
    summary:
      "Open the public demo from the site with no account, look around it and ask the copilot (AGENT_MOCK_MODEL=true)",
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
  "sign-in": {
    files: [
      "apps/web/src/app/(auth)/_components/auth-form.tsx",
      "apps/web/src/auth/auth-answer.ts",
    ],
    route: "/auth/login",
    run: async ({ baseUrl, page }) => {
      await openHydrated(page, `${baseUrl}/auth/login`);
      await page.getByRole("textbox", { name: "Email" }).fill(SEEDED_EMAIL);
      await page.getByRole("button", { name: "Continue with email" }).click();
      const sent = await see(page, "We sent a");

      const code = execFileSync("pnpm", ["--silent", "sign-in-code", SEEDED_EMAIL], {
        encoding: "utf-8",
      }).trim();

      const input = page.locator("input[autocomplete='one-time-code']");
      await input.fill(code === "000000" ? "111111" : "000000");
      const refused = await see(page, "That code isn't right");
      await input.fill(code);

      return [sent, refused, await see(page, "3 objects across 1 data source")];
    },
    signsInItself: true,
    surface: "web",
    summary: "Sign in by emailed code: a wrong one is refused in the page, the right one signs in",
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
      "apps/web/src/components/app/visitor-notice.tsx",
    ],
    route: "/waitlist",
    run: async ({ baseUrl, page, stamp }) => {
      const address = `e2e-${stamp}@example.com`;

      await openHydrated(page, `${baseUrl}/demo`);
      await page.getByRole("link", { name: "Get your own" }).click();
      await page.waitForURL(`${baseUrl}/waitlist`);
      const opened = await see(page, "Dataembed is invite-only for now.");
      await page.getByRole("textbox", { name: "Email" }).fill(address);
      await page.getByRole("button", { name: "Join the waitlist" }).click();

      return [opened, await see(page, `We'll email ${address} once you're in.`)];
    },
    signsInItself: true,
    surface: "web",
    summary:
      "Join the waitlist from the public demo (invite-only: the server needs OPERATOR_EMAILS set)",
  },
} satisfies Record<string, Flow>;

export type FlowName = keyof typeof FLOWS;
