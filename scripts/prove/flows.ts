import type { Page } from "playwright-core";
import { z } from "zod";

import { mintSignInCode, SEEDED_EMAIL } from "../app-session.ts";
import type { SurfaceName } from "./surfaces.ts";

/** What a flow gets: a page already signed in (unless the flow signs in itself) and the run's ids. */
interface FlowContext {
  readonly page: Page;
  readonly baseUrl: string;
  readonly slug: string;
  readonly stamp: string;
}

/** One feature an agent can reach directly, and the words on screen that prove it worked. */
export interface Flow {
  readonly summary: string;
  readonly surface: SurfaceName;
  readonly route: string;
  readonly files: readonly string[];
  readonly signsInItself: boolean;
  readonly run: (context: FlowContext) => Promise<readonly string[]>;
}

const SEEN_WITHIN_MS = 30_000;

const see = async (page: Page, text: string) => {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: SEEN_WITHIN_MS });

  return text;
};

const openHydrated = async (page: Page, url: string) => {
  await page.goto(url, { waitUntil: "networkidle" });
};

const WORKSPACE = "apps/web/src/app/(app)/[workspace]";

const updateStateSchema = z.object({ status: z.string() });

/** Every flow `pnpm prove` can drive, by name. `pnpm prove --list` prints this map. */
export const FLOWS = {
  "account-name": {
    files: [`${WORKSPACE}/settings/account/_components/account-settings.tsx`],
    route: "/<slug>/settings/account",
    run: async ({ baseUrl, page, slug, stamp }) => {
      await openHydrated(page, `${baseUrl}/${slug}/settings/account`);
      await page.getByRole("textbox", { name: "Name" }).fill(`Proved ${stamp}`);
      await page.getByRole("button", { name: "Save" }).click();

      return [await see(page, "Name saved")];
    },
    signsInItself: false,
    summary: "Change your own name from account settings",
    surface: "web",
  },
  "desktop-shell": {
    files: ["apps/desktop/src/main/index.ts", "apps/desktop/src/preload/index.ts"],
    route: "/<slug>",
    run: async ({ page }) => {
      const seen = await see(page, "across 1 data source");
      const answer = await page.evaluate("window.desktopBridge.updateState()");

      return [seen, `updateState: ${updateStateSchema.parse(answer).status}`];
    },
    signsInItself: false,
    summary: "The Mac app's window shows the workspace, and its shell answers the page",
    surface: "desktop",
  },
  records: {
    files: [`${WORKSPACE}/objects`, "apps/web/src/components/records"],
    route: "/<slug>/objects/companies",
    run: async ({ baseUrl, page, slug }) => {
      await openHydrated(page, `${baseUrl}/${slug}/objects/companies`);

      return [await see(page, "Acme Corp")];
    },
    signsInItself: false,
    summary: "Open an object and read its records from the customer's Postgres",
    surface: "web",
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

      const sent = await see(page, "We sent a 6-digit code");
      const code = mintSignInCode(SEEDED_EMAIL);
      const input = page.locator("#code");

      await input.fill(code === "000000" ? "111111" : "000000");

      const refused = await see(page, "That code isn't right");

      await input.fill(code);
      await page.waitForURL((url) => !url.pathname.startsWith("/auth"), {
        timeout: SEEN_WITHIN_MS,
      });

      return [sent, refused, await see(page, "across 1 data source")];
    },
    signsInItself: true,
    summary: "Sign in by emailed code: a wrong one is refused in the page, the right one signs in",
    surface: "web",
  },
} as const satisfies Record<string, Flow>;

export type FlowName = keyof typeof FLOWS;
