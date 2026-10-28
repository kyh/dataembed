/**
 * The people's browsers (Playwright's Chromium), signed in with the cookies their HTTP sign-up got.
 */
import type { Browser, BrowserContext } from "playwright";
import { chromium } from "playwright";

import type { Person } from "./people";

export const launchBrowser = () => chromium.launch();

/** A browser context signed in as `person`. */
export const browserFor = async (browser: Browser, person: Person): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: person.origin });
  const { hostname } = new URL(person.origin);
  await context.addCookies(
    [...person.cookies].map(([name, value]) => ({
      domain: hostname,
      httpOnly: true,
      name,
      path: "/",
      sameSite: "Lax",
      value,
    })),
  );
  return context;
};
