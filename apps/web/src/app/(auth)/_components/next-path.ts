import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { sameOriginPath } from "@/lib/paths";

export const DEFAULT_NEXT_PATH = APP_ENTRY_PATH;

/**
 * One value out of Next's `searchParams`. A repeated query key
 * (`?next=/a&next=/b`) arrives as an array, so every read has to narrow before
 * reaching for a string method.
 */
export type SearchParamValue = string | string[] | null | undefined;

/** First value of a query key — same semantics as `URLSearchParams.get`. */
export const firstSearchParam = (value: SearchParamValue): string | undefined =>
  Array.isArray(value) ? value[0] : (value ?? undefined);

/**
 * Narrows an untrusted `?next=` value to a same-origin path (`sameOriginPath`), else the home
 * page. Accepts the raw shapes both a server `searchParams` read and a client query lookup
 * produce.
 */
export const safeNextPath = (value: SearchParamValue): string =>
  sameOriginPath(firstSearchParam(value) ?? "") ?? DEFAULT_NEXT_PATH;

/** Every value of a query key, in order (an empty one included). */
const valuesOf = (value: SearchParamValue): readonly string[] => {
  if (Array.isArray(value)) {
    return value;
  }
  return value === null || value === undefined ? [] : [value];
};

/** A page's `searchParams`, as Next hands them over. */
export type PageSearchParams = Record<string, SearchParamValue>;

/**
 * The authorization query an app's OAuth sign-in carries (the provider signed it: it has `sig`),
 * as the query string it was; null when the page wasn't opened by one. Signing in or up on a page
 * opened with it continues the authorization, so the links between the pages keep it.
 */
export const oauthQueryOf = (searchParams: PageSearchParams): string | null => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    for (const each of valuesOf(value)) {
      params.append(key, each);
    }
  }
  return params.has("sig") ? params.toString() : null;
};

/**
 * A link to the login or register page, carrying a safe `?next=` along so
 * signing in (or switching forms) doesn't drop where the person was headed (an
 * invite link, a page that needed a session) — or, during an app's OAuth
 * sign-in, its whole signed query.
 */
export const authPageHref = (
  page: "/auth/login" | "/auth/register",
  next: SearchParamValue,
  oauthQuery: string | null = null,
): string => {
  if (oauthQuery !== null) {
    return `${page}?${oauthQuery}`;
  }
  const nextPath = safeNextPath(next);
  return nextPath === DEFAULT_NEXT_PATH ? page : `${page}?next=${encodeURIComponent(nextPath)}`;
};
