import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { SITE_PAGE_PATHS } from "./agent/site-pages.ts";
import { docPageCard, pageMetadata, sitePageCard, titleFromRead } from "./page-metadata.ts";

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
        alt: "Dataembed — Malleable software on your own data",
        height: 630,
        url: "/opengraph-image",
        width: 1200,
      },
    ]);
    assert.equal(metadata.twitter?.creator, "@kaiyuhsu");
  });

  test("leaves the Twitter card's title, description and image for Next to copy from Open Graph", () => {
    assert.deepEqual(metadata.twitter, { card: "summary_large_image", creator: "@kaiyuhsu" });
  });

  test("a page's own card replaces the site card", () => {
    const card = { alt: "API", url: "/og/docs/api/image.png" };
    const doc = pageMetadata({ card, description: "API.", path: "/docs/api", title: "API" });
    assert.deepEqual(doc.openGraph?.images, [{ ...card, height: 630, width: 1200 }]);
  });
});

describe("cards", () => {
  test("every site page gets its own card under /og/, which the proxy skips", () => {
    for (const path of SITE_PAGE_PATHS) {
      assert.equal(
        sitePageCard({ data: { title: "T" }, url: path }).url,
        `/og/pages${path}/image.png`,
      );
    }
  });

  test("a docs page's card ends in image.png, so the docs index has one too", () => {
    assert.equal(
      docPageCard({ data: { title: "API" }, slugs: ["api"] }).url,
      "/og/docs/api/image.png",
    );
    assert.equal(docPageCard({ data: { title: "Docs" }, slugs: [] }).url, "/og/docs/image.png");
  });
});

const labelOf = ({ label }: { label: string }) => label;
const answered = async () => await Promise.resolve({ label: "Globex" });
const refused = async () => await Promise.reject(new Error("Not a member of this workspace"));

describe("titleFromRead", () => {
  test("titles the page by what its read answers", async () => {
    assert.deepEqual(await titleFromRead(answered, labelOf, "Record"), { title: "Globex" });
  });

  test("a refused or failed read keeps the page's fixed title", async () => {
    assert.deepEqual(await titleFromRead(refused, labelOf, "Record"), { title: "Record" });
  });
});
