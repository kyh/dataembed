import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { prosePages } from "./agent/site-pages";
import { noIndex, ogVideoTags, pageMetadata, prosePageCard } from "./page-metadata";
import { siteConfig } from "./site-config";

describe("pageMetadata", () => {
  const metadata = pageMetadata({ description: "About us.", path: "/about", title: "About" });

  test("the canonical and og:url are the page's own path", () => {
    assert.equal(metadata.alternates?.canonical, "/about");
    assert.equal(metadata.openGraph?.url, "/about");
  });

  test("restates the site-wide Open Graph and Twitter fields a page override would drop", () => {
    assert.equal(metadata.openGraph?.siteName, "Dataembed");
    assert.equal(metadata.openGraph?.locale, "en_US");
    assert.deepEqual(metadata.openGraph?.images, [
      {
        alt: "Dataembed — Search the web like a database",
        height: 630,
        url: "/opengraph-image",
        width: 1200,
      },
    ]);
    assert.equal(metadata.twitter?.creator, "@kaiyuhsu");
  });

  test("a page's own card replaces the site card on both", () => {
    const card = { alt: "API", url: "/og/docs/api/image.png" };
    const doc = pageMetadata({ card, description: "API.", path: "/docs/api", title: "API" });
    const images = [{ ...card, height: 630, width: 1200 }];
    assert.deepEqual(doc.openGraph?.images, images);
    assert.deepEqual(doc.twitter?.images, images);
  });

  test("every prose page gets its own card under /og/, which the proxy skips", () => {
    for (const page of prosePages) {
      const { url } = prosePageCard(page);
      assert.equal(url, `/og/pages${page.path}/image.png`);
      assert.ok(url.startsWith("/og/"));
    }
  });
});

test("the og:video tags are absolute, mp4 and 1200×630", () => {
  assert.deepEqual(ogVideoTags, [
    {
      height: 630,
      secureUrl: `${siteConfig.url}/og/og.mp4`,
      type: "video/mp4",
      url: `${siteConfig.url}/og/og.mp4`,
      width: 1200,
    },
  ]);
});

test("noIndex keeps a page out of the index and its links unfollowed", () => {
  assert.deepEqual(noIndex, { follow: false, index: false });
});
