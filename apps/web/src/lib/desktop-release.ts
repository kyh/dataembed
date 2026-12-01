import { z } from "zod";

import release from "./desktop-release.json" with { type: "json" };

const httpsUrl = z.url({ protocol: /^https$/u });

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
  pubDate: z.iso.datetime(),
  update: z.strictObject({
    /** The zip's SHA-512, base64, which the updater checks the download against. */
    sha512: z.base64().min(1),
    size: z.int().positive(),
    /** The universal zip of the .app, which electron-updater installs on both Mac architectures. */
    url: httpsUrl,
  }),
  version: z.string().regex(SEMVER),
});

type DesktopRelease = z.infer<typeof desktopReleaseSchema>;

export const desktopRelease = desktopReleaseSchema.nullable().parse(release);

const yamlText = (text: string) => JSON.stringify(text);

/**
 * What every shipped app's updater reads at /desktop/latest-mac.yml: no content while there is
 * nothing to install, else electron-updater's update info for its generic provider, naming the one
 * universal zip for both Mac architectures. Every string is written as a JSON string, which YAML
 * reads as a double-quoted scalar.
 */
export const feedResponse = (latest: DesktopRelease | null) => {
  if (latest === null) {
    return new Response(null, { status: 204 });
  }

  const { sha512, size, url } = latest.update;

  const lines = [
    `version: ${yamlText(latest.version)}`,
    "files:",
    `  - url: ${yamlText(url)}`,
    `    sha512: ${yamlText(sha512)}`,
    `    size: ${size}`,
    `path: ${yamlText(url)}`,
    `sha512: ${yamlText(sha512)}`,
    `releaseDate: ${yamlText(latest.pubDate)}`,
    `releaseNotes: ${yamlText(latest.notes)}`,
  ];

  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/yaml; charset=utf-8" },
  });
};

/** /download/mac: the latest DMG, wherever its release put it. */
export const downloadResponse = (latest: DesktopRelease | null) =>
  latest === null
    ? new Response("There is no Mac release yet.", {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        status: 404,
      })
    : Response.redirect(latest.dmg, 307);
