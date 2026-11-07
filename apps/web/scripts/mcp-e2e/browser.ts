/**
 * The people's browsers (Playwright's Chromium), signed in with the cookies their HTTP sign-up got
 * and sending from the run's address (`CLIENT_ADDRESS`).
 */
import type { Browser, BrowserContext } from "playwright";

import { CLIENT_ADDRESS } from "./client-address";
import type { Person } from "./people";

/** A browser context signed in as `person`, in `timezoneId` when it names one. */
export const browserFor = async (
  browser: Browser,
  person: Person,
  timezoneId?: string,
): Promise<BrowserContext> => {
  const context = await browser.newContext({
    baseURL: person.origin,
    extraHTTPHeaders: { "x-forwarded-for": CLIENT_ADDRESS },
    timezoneId,
  });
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
