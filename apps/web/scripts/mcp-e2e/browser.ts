import type { Browser } from "playwright";

import { CLIENT_ADDRESS } from "./client-address";
import type { Person } from "./people";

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
) => {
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
