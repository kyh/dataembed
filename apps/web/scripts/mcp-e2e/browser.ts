/**
 * The people's browsers (Playwright's Chromium), signed in with the cookies their HTTP sign-up got
 * and sending from the run's address (`CLIENT_ADDRESS`).
 */
import type { Browser, BrowserContext } from "playwright";

import { CLIENT_ADDRESS } from "./client-address";
import type { Person } from "./people";

/** A first request to a page of `next dev` compiles it. */
const NAVIGATION_TIMEOUT_MS = 180_000;

/** Where a browser says its viewer is. */
export interface ViewerPlace {
  locale?: string;
  timezoneId?: string;
}

/** A browser context signed in as `person`, in the `locale` and `timezoneId` it names. */
export const browserFor = async (
  browser: Browser,
  person: Person,
  { locale, timezoneId }: ViewerPlace = {},
): Promise<BrowserContext> => {
  const context = await browser.newContext({
    baseURL: person.origin,
    extraHTTPHeaders: { "x-forwarded-for": CLIENT_ADDRESS },
    locale,
    timezoneId,
  });
  context.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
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
