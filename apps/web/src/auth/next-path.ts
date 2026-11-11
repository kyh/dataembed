import { APP_ENTRY_PATH, sameOriginPath } from "@repo/contract/workspace/workspace-paths";

export const DEFAULT_NEXT_PATH = APP_ENTRY_PATH;

/** A repeated key (`?next=/a&next=/b`) arrives as an array. */
export type SearchParamValue = string | string[] | null | undefined;

export const firstSearchParam = (value: SearchParamValue): string | undefined =>
  Array.isArray(value) ? value[0] : (value ?? undefined);

/** An untrusted `?next=` narrowed to a same-origin path, else the home page. */
export const safeNextPath = (value: SearchParamValue): string =>
  sameOriginPath(firstSearchParam(value) ?? "") ?? DEFAULT_NEXT_PATH;

const valuesOf = (value: SearchParamValue): readonly string[] => {
  if (Array.isArray(value)) {
    return value;
  }
  return value === null || value === undefined ? [] : [value];
};

export type PageSearchParams = Record<string, SearchParamValue>;

/** The provider-signed (`sig`) query of an app's OAuth sign-in, which links between pages keep. */
export const oauthQueryOf = (searchParams: PageSearchParams): string | null => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    for (const each of valuesOf(value)) {
      params.append(key, each);
    }
  }
  return params.has("sig") ? params.toString() : null;
};

/** Carries `?next=` (or an OAuth sign-in's signed query), so switching forms keeps the way on. */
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
