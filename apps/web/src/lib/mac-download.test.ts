import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { dmgUrlOf, LATEST_RELEASE_URL, latestReleaseSchema } from "./mac-download.ts";

const DOWNLOADS = "https://github.com/kyh/dataembed/releases/download/v1.2.0";

const asset = (name: string) => ({ browser_download_url: `${DOWNLOADS}/${name}`, name });

describe("the Mac download link", () => {
  test("names the latest release's universal DMG", () => {
    const release = latestReleaseSchema.parse({
      assets: [
        asset("Dataembed-1.2.0-universal.zip"),
        asset("Dataembed-1.2.0-universal.zip.blockmap"),
        asset("Dataembed-1.2.0-universal.dmg"),
        asset("latest-mac.yml"),
      ],
    });

    assert.equal(dmgUrlOf(release), `${DOWNLOADS}/Dataembed-1.2.0-universal.dmg`);
  });

  test("falls back to the release page when there is no DMG to name", () => {
    const release = latestReleaseSchema.parse({ assets: [asset("Dataembed-1.2.0-universal.zip")] });

    assert.equal(dmgUrlOf(release), LATEST_RELEASE_URL);
    assert.equal(dmgUrlOf(null), LATEST_RELEASE_URL);
  });

  test("refuses a DMG served over plain HTTP", () => {
    const insecure = {
      assets: [{ browser_download_url: "http://example.com/a.dmg", name: "a-universal.dmg" }],
    };

    assert.equal(latestReleaseSchema.safeParse(insecure).success, false);
  });
});
