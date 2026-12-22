import { execFileSync } from "node:child_process";
import { chmod, chown, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import { _electron, chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { z } from "zod";

import { chromiumPath, inheritedEnv } from "../env.ts";

const ROOT_DIR = path.resolve(import.meta.dirname, "../..");
const DESKTOP_DIR = path.join(ROOT_DIR, "apps/desktop");

const COLD_COMPILE_MS = 90_000;

const VIEWPORT = { height: 900, width: 1280 };

/** Where a flow runs: the web app in Chromium, or the Mac app's shell in Electron. */
export type SurfaceName = "desktop" | "web";

interface Surface {
  readonly page: Page;
  readonly close: () => Promise<void>;
}

interface Cookie {
  readonly domain: string;
  readonly name: string;
  readonly path: string;
  readonly value: string;
}

interface OpenOptions {
  readonly baseUrl: string;
  readonly clientIp: string;
  readonly cookies: readonly Cookie[];
  readonly route: string;
}

const launchChromium = async () => {
  const executablePath = chromiumPath();

  try {
    return await chromium.launch(executablePath === undefined ? {} : { executablePath });
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);

    throw new Error(
      `could not launch Chromium (${reason}). ` +
        "Run `pnpm exec playwright-core install chromium-headless-shell`, " +
        "or point PROVE_CHROMIUM at a Chromium binary.",
      { cause: error },
    );
  }
};

const headersFor = (clientIp: string) => ({ "x-forwarded-for": clientIp });

const openWeb = async (browser: Browser, { baseUrl, clientIp, cookies, route }: OpenOptions) => {
  const context = await browser.newContext({
    extraHTTPHeaders: headersFor(clientIp),
    viewport: VIEWPORT,
  });

  context.setDefaultNavigationTimeout(COLD_COMPILE_MS);
  await context.addCookies([...cookies]);
  const page = await context.newPage();
  await page.goto(`${baseUrl}${route}`);

  return {
    close: async () => {
      await context.close();
    },
    page,
  } satisfies Surface;
};

const buildDesktop = () => {
  try {
    execFileSync("pnpm", ["--silent", "-F", "@repo/desktop", "build"], { stdio: "pipe" });
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);

    throw new Error(`pnpm -F @repo/desktop build failed: ${reason}`, { cause: error });
  }
};

const NOBODY = 65_534;

const unprivileged = async (binary: string, dir: string, home: string) => {
  const executablePath = path.join(dir, "electron");

  // WARNING: root runs this script, so nobody owns only `home`, never the folder the script is in.
  await chmod(dir, 0o755);
  await chown(home, NOBODY, NOBODY);
  await writeFile(
    executablePath,
    [
      "#!/bin/sh",
      'for arg do shift; [ "$arg" = --no-sandbox ] || set -- "$@" "$arg"; done',
      "unset XDG_CONFIG_HOME XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_RUNTIME_DIR",
      `HOME='${home}' exec setpriv --reuid=${NOBODY} --regid=${NOBODY} --clear-groups -- '${binary}' "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  return executablePath;
};

const openDesktop = async ({ baseUrl, clientIp, cookies, route }: OpenOptions) => {
  const { hostname, port, protocol } = new URL(baseUrl);

  if (protocol !== "http:" || hostname !== "localhost") {
    throw new Error(`the shell opens http://localhost in development, not ${baseUrl}`);
  }

  const binary = z
    .string()
    .parse(createRequire(path.join(DESKTOP_DIR, "package.json"))("electron"));

  const dir = await mkdtemp(path.join(tmpdir(), "prove-desktop-"));
  const home = path.join(dir, "home");

  await mkdir(home);

  const forget = async () => {
    await rm(dir, { force: true, recursive: true });
  };

  const launch = async () => {
    const root = process.getuid?.() === 0;

    try {
      return await _electron.launch({
        args: [
          `--user-data-dir=${path.join(home, "profile")}`,
          ...(process.platform === "linux"
            ? ["--ozone-platform=headless", "--ozone-override-screen-size=1280,900"]
            : []),
          DESKTOP_DIR,
        ],
        env: { ...inheritedEnv(), PORT: port === "" ? "80" : port },
        executablePath: root ? await unprivileged(binary, dir, home) : binary,
      });
    } catch (error) {
      await forget();

      const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);

      const asNobody = root
        ? ` (as root, prove runs Electron as nobody through setpriv, so uid ${NOBODY} must be able to read ${ROOT_DIR})`
        : "";

      throw new Error(`could not launch the Mac app's shell${asNobody}: ${reason}`, {
        cause: error,
      });
    }
  };

  const app = await launch();

  const close = async () => {
    await app.close();
    await forget();
  };

  try {
    const page = await app.firstWindow({ timeout: COLD_COMPILE_MS });
    await page.waitForLoadState("load", { timeout: COLD_COMPILE_MS });
    await app.context().setExtraHTTPHeaders(headersFor(clientIp));
    app.context().setDefaultNavigationTimeout(COLD_COMPILE_MS);
    await app.context().addCookies([...cookies]);
    await page.goto(`${baseUrl}${route}`);

    return { close, page } satisfies Surface;
  } catch (error) {
    await close();
    throw error;
  }
};

/** Opens flows' surfaces for one run: one Chromium for the web flows, one build of the shell. */
export const surfaces = () => {
  let browser: Promise<Browser> | null = null;
  let built = false;

  return {
    close: async () => {
      const open = await browser;
      await open?.close();
    },
    open: async (surface: SurfaceName, options: OpenOptions) => {
      switch (surface) {
        case "web": {
          browser ??= launchChromium();

          return await openWeb(await browser, options);
        }

        case "desktop": {
          if (!built) {
            buildDesktop();
            built = true;
          }

          return await openDesktop(options);
        }

        default: {
          return surface satisfies never;
        }
      }
    },
  };
};
