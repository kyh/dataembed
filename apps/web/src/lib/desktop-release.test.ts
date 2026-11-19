import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { desktopReleaseSchema, downloadResponse, feedResponse } from "./desktop-release";

const BLOB = "https://store.public.blob.vercel-storage.com/desktop/1.2.0";

const RELEASE = desktopReleaseSchema.parse({
  dmg: `${BLOB}/Dataembed_1.2.0_universal.dmg`,
  notes: "Boards open faster.",
  pubDate: "2026-11-17T09:00:00.000Z",
  updater: {
    signature: "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==",
    url: `${BLOB}/Dataembed.app.tar.gz`,
  },
  version: "1.2.0",
});

describe("the Mac app's release", () => {
  test("refuses what a shipped app's updater couldn't read or shouldn't trust", () => {
    const broken = [
      { ...RELEASE, dmg: `http://example.com/Dataembed.dmg` },
      {
        ...RELEASE,
        updater: { ...RELEASE.updater, url: "http://example.com/Dataembed.app.tar.gz" },
      },
      { ...RELEASE, updater: { ...RELEASE.updater, signature: "" } },
      { ...RELEASE, pubDate: "17 November 2026" },
      { ...RELEASE, version: "1.2" },
      { ...RELEASE, channel: "beta" },
    ];

    for (const release of broken) {
      assert.equal(desktopReleaseSchema.safeParse(release).success, false, JSON.stringify(release));
    }
  });

  test("the feed has no content before the first release", async () => {
    const response = feedResponse(null);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
  });

  test("the feed is Tauri's static manifest, the universal archive for both architectures", async () => {
    const response = feedResponse(RELEASE);
    assert.equal(response.status, 200);
    const archive = { signature: RELEASE.updater.signature, url: RELEASE.updater.url };
    assert.deepEqual(await response.json(), {
      notes: "Boards open faster.",
      platforms: { "darwin-aarch64": archive, "darwin-x86_64": archive },
      pub_date: "2026-11-17T09:00:00.000Z",
      version: "1.2.0",
    });
  });

  test("the download goes to the DMG, and is not found before the first release", () => {
    const download = downloadResponse(RELEASE);
    assert.equal(download.status, 307);
    assert.equal(download.headers.get("location"), RELEASE.dmg);
    assert.equal(downloadResponse(null).status, 404);
  });
});
