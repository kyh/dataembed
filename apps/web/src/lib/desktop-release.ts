import { z } from "zod";

import release from "./desktop-release.json";

const httpsUrl = z.url({ protocol: /^https$/u });

/** Tauri's updater compares versions as semver (https://semver.org). */
const SEMVER =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/iu;

/**
 * The Mac app's latest release, as `pnpm desktop:release --publish` writes it into
 * `desktop-release.json` (`null` before the first). Parsed as the module loads, so a malformed
 * release fails the build instead of every shipped app's update check.
 */
export const desktopReleaseSchema = z.strictObject({
  dmg: httpsUrl,
  notes: z.string(),
  // Tauri reads `pub_date` as RFC 3339, which a UTC ISO 8601 time is.
  pubDate: z.iso.datetime(),
  updater: z.strictObject({
    /** The `.sig` file `tauri build` writes beside the archive, as it is. */
    signature: z.string().min(1),
    url: httpsUrl,
  }),
  version: z.string().regex(SEMVER),
});

type DesktopRelease = z.infer<typeof desktopReleaseSchema>;

export const desktopRelease = desktopReleaseSchema.nullable().parse(release);

/**
 * What every shipped app's updater reads at /desktop/latest.json: no content while there is
 * nothing to install, else Tauri v2's static manifest
 * (https://v2.tauri.app/plugin/updater/#static-json-file). The archive is universal, so both Mac
 * architectures get the same one.
 */
export const feedResponse = (latest: DesktopRelease | null): Response => {
  if (latest === null) {
    return new Response(null, { status: 204 });
  }
  const archive = { signature: latest.updater.signature, url: latest.updater.url };
  return Response.json({
    notes: latest.notes,
    platforms: { "darwin-aarch64": archive, "darwin-x86_64": archive },
    pub_date: latest.pubDate,
    version: latest.version,
  });
};

/** /download/mac: the latest DMG, wherever its release put it. */
export const downloadResponse = (latest: DesktopRelease | null): Response =>
  latest === null
    ? new Response("There is no Mac release yet.", {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        status: 404,
      })
    : Response.redirect(latest.dmg, 307);
