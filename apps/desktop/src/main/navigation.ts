const OAUTH_ORIGINS = ["https://github.com"] as const;

const REDIRECT_ORIGINS = ["https://dataembed.com"] as const;

const EXTERNAL_SCHEMES = new Set(["http:", "https:", "mailto:"]);

const ROUTE_MAX = 2048;

const UNREACHABLE_CODES = new Set([-21, -102, -105, -106, -109, -118, -137]);

const parse = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

const isTuple = (url: URL) => url.protocol === "http:" || url.protocol === "https:";

/** Every origin a window may load: the web app's, the sign-in providers' and the apex. */
export const allowedOrigins = (appUrl: string) => [
  new URL(appUrl).origin,
  ...OAUTH_ORIGINS,
  ...REDIRECT_ORIGINS,
];

const isWrittenByPage = (url: URL) =>
  url.protocol === "about:" && (url.pathname === "blank" || url.pathname === "srcdoc");

/** Whether a window, or a frame in it, may load `target`, compared by origin, never by prefix. */
export const keeps = (target: string, allowed: readonly string[]) => {
  const url = parse(target);

  if (url === null) {
    return false;
  }

  return (isTuple(url) && allowed.includes(url.origin)) || isWrittenByPage(url);
};

/** Whether a new-window request for `target` goes to the system: a web page or mail. */
export const opensExternally = (target: string) => {
  const url = parse(target);

  return url !== null && EXTERNAL_SCHEMES.has(url.protocol);
};

const isPlainPath = (path: string) =>
  path.length <= ROUTE_MAX &&
  path.startsWith("/") &&
  !path.startsWith("//") &&
  !path.includes("\\") &&
  !/[\s\p{Cc}]/u.test(path);

/** `path` as a page of the web app, or null for anything that would leave it. */
export const route = (appUrl: string, path: string) => {
  if (!isPlainPath(path)) {
    return null;
  }

  const app = new URL(appUrl);
  const target = new URL(path, app);

  return target.origin === app.origin ? target.toString() : null;
};

/** Whether a download of `target` is the web app's own (an export, a blob it made). */
export const mayDownload = (target: string, appUrl: string) => {
  const url = parse(target);

  if (url === null) {
    return false;
  }

  const origin = url.protocol === "blob:" ? parse(url.pathname)?.origin : url.origin;

  return origin !== undefined && origin !== "null" && origin === new URL(appUrl).origin;
};

/**
 * Whether a page that failed with Chromium's net error `code` couldn't reach the server (offline,
 * refused, unresolved, timed out), so loading it again later may work.
 */
export const retriesLoad = (code: number) => UNREACHABLE_CODES.has(code);

const FIRST_RETRY_MS = 2000;
const LONGEST_RETRY_MS = 30_000;

/** How long to wait before the next try, after `failures` in a row: doubling, up to 30 seconds. */
export const retryDelayOf = (failures: number) =>
  Math.min(FIRST_RETRY_MS * 2 ** failures, LONGEST_RETRY_MS);
