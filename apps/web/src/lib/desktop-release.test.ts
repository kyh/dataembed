import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { desktopReleaseSchema, downloadResponse, feedResponse } from "./desktop-release.ts";

const BLOB = "https://store.public.blob.vercel-storage.com/desktop/1.2.0";

const RELEASE = desktopReleaseSchema.parse({
  dmg: `${BLOB}/Dataembed-1.2.0-universal.dmg`,
  notes: "Boards open faster.",
  pubDate: "2026-11-17T09:00:00.000Z",
  update: {
    sha512: "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==",
    size: 104_857_600,
    url: `${BLOB}/Dataembed-1.2.0-universal-mac.zip`,
  },
  version: "1.2.0",
});

describe("the Mac app's release", () => {
  test("refuses what a shipped app's updater couldn't read or shouldn't trust", () => {
    const broken = [
      { ...RELEASE, dmg: `http://example.com/Dataembed.dmg` },
      {
        ...RELEASE,
        update: { ...RELEASE.update, url: "http://example.com/Dataembed-mac.zip" },
      },
      { ...RELEASE, update: { ...RELEASE.update, sha512: "" } },
      { ...RELEASE, update: { ...RELEASE.update, sha512: "not base64!" } },
      { ...RELEASE, update: { ...RELEASE.update, size: 0 } },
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

  test("the feed is electron-updater's update info, the universal zip for both architectures", async () => {
    const response = feedResponse(RELEASE);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/yaml; charset=utf-8");
    assert.equal(
      await response.text(),
      [
        'version: "1.2.0"',
        "files:",
        `  - url: "${RELEASE.update.url}"`,
        `    sha512: "${RELEASE.update.sha512}"`,
        "    size: 104857600",
        `path: "${RELEASE.update.url}"`,
        `sha512: "${RELEASE.update.sha512}"`,
        'releaseDate: "2026-11-17T09:00:00.000Z"',
        'releaseNotes: "Boards open faster."',
        "",
      ].join("\n"),
    );
  });

  test("a note's quotes and lines stay inside its YAML string", async () => {
    const text = await feedResponse({ ...RELEASE, notes: 'Say "hi"\nversion: 9.9.9' }).text();
    assert.ok(text.includes('releaseNotes: "Say \\"hi\\"\\nversion: 9.9.9"'));
    assert.equal(text.match(/^version:/gmu)?.length, 1);
  });

  test("the download goes to the DMG, and is not found before the first release", () => {
    const download = downloadResponse(RELEASE);
    assert.equal(download.status, 307);
    assert.equal(download.headers.get("location"), RELEASE.dmg);
    assert.equal(downloadResponse(null).status, 404);
  });
});
