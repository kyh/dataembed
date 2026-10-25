/**
 * Records the og:video: the results page's real webset grid filling in row by
 * row, then the Dataembed mark over its tagline (`src/app/og-scene`), captured frame by frame in Chromium and encoded
 * with ffmpeg into `public/og/og.mp4`, plus its poster `public/og/og-poster.jpg`.
 *
 *   pnpm -F @repo/web og:video                       # starts its own dev server
 *   pnpm -F @repo/web og:video --url http://localhost:3000   # one started with OG_SCENE=1
 *
 * Its own dev server needs what `pnpm dev:web` needs: a root `.env` (copy
 * `.env.example`); no database is touched. Requires Node 24, ffmpeg on PATH
 * and a Playwright Chromium (`PLAYWRIGHT_BROWSERS_PATH`). Not part of
 * `pnpm verify` or the build.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { ChildProcess } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";

const WIDTH = 1200;
const HEIGHT = 630;
const FPS = 30;
/** Matches `SCENE_DURATION_MS` in the scene. */
const DURATION_MS = 8400;
/** The poster frame: every row verified, before the end beat covers them. */
const POSTER_MS = 5900;
const PORT = 3123;

const appDir = path.resolve(import.meta.dirname, "..");
const outDir = path.join(appDir, "public", "og");

const { values } = parseArgs({ options: { url: { type: "string" } } });

const waitForScene = async (url: string) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    await sleep(1000);
  }
  throw new Error(`${url} never answered 200`);
};

const startDevServer = (): ChildProcess =>
  spawn("pnpm", ["with-env", "next", "dev", "--turbopack", "--port", String(PORT)], {
    cwd: appDir,
    // Its own process group, so stopping it also stops the eve server it starts.
    detached: true,
    env: { ...process.env, OG_SCENE: "1" },
    stdio: "ignore",
  });

const stopDevServer = (server: ChildProcess) => {
  if (server.pid !== undefined) {
    process.kill(-server.pid, "SIGTERM");
  }
};

const encoder = (file: string) =>
  spawn(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-framerate",
      String(FPS),
      "-i",
      "-",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "28",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "high",
      "-movflags",
      "+faststart",
      file,
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );

const record = async (sceneUrl: string) => {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  try {
    // Drawn at 2x and shot at CSS size, so every edge is supersampled.
    const page = await browser.newPage({
      deviceScaleFactor: 2,
      viewport: { height: HEIGHT, width: WIDTH },
    });
    await page.goto(sceneUrl, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.ogSceneSeek !== undefined);
    await page.evaluate(() => document.fonts.ready);
    // The dev overlay's badge is no part of the page.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });

    // The seek commits synchronously (flushSync), and a screenshot waits for the next paint.
    const seek = async (ms: number) => {
      await page.evaluate((at) => window.ogSceneSeek?.(at), ms);
    };

    const ffmpeg = encoder(path.join(outDir, "og.mp4"));
    const closed = once(ffmpeg, "close");
    const frames = Math.round((DURATION_MS / 1000) * FPS);
    for (let frame = 0; frame < frames; frame += 1) {
      await seek((frame * 1000) / FPS);
      const png = await page.screenshot({ scale: "css", type: "png" });
      if (!ffmpeg.stdin.write(png)) {
        await once(ffmpeg.stdin, "drain");
      }
    }
    ffmpeg.stdin.end();
    const [code] = await closed;
    if (code !== 0) {
      throw new Error(`ffmpeg exited with ${String(code)}`);
    }

    await seek(POSTER_MS);
    await page.screenshot({
      path: path.join(outDir, "og-poster.jpg"),
      quality: 88,
      scale: "css",
      type: "jpeg",
    });
  } finally {
    await browser.close();
  }
};

const main = async () => {
  const base = values.url ?? `http://localhost:${String(PORT)}`;
  const sceneUrl = new URL("/og-scene", base).toString();
  const server = values.url ? null : startDevServer();
  try {
    await waitForScene(sceneUrl);
    await record(sceneUrl);
  } finally {
    if (server) {
      stopDevServer(server);
    }
  }
  process.stdout.write(`Wrote ${path.relative(appDir, outDir)}/og.mp4 and og-poster.jpg\n`);
};

await main();
