import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { aboutPage } from "./site-pages";
import {
  buildDocBreadcrumbs,
  buildDocPageGraph,
  buildHomeGraph,
  buildOrganization,
  buildProsePageGraph,
  buildTechArticle,
  buildVideoObject,
  serializeJsonLd,
} from "./structured-data";

describe("buildOrganization", () => {
  const organization = buildOrganization();

  test("carries the identity fields an agent resolves an entity by", () => {
    assert.equal(organization.name, "Dataembed");
    assert.equal(organization.url, "https://www.dataembed.com");
    assert.deepEqual(organization.sameAs, ["https://github.com/kyh", "https://x.com/kaiyuhsu"]);
  });

  test("every contactPoint has an email, a contactType and a url", () => {
    for (const point of organization.contactPoint) {
      assert.equal(point.email, "kai@kyh.io");
      assert.ok(point.contactType.length > 0);
      assert.match(point.url, /^https:\/\//u);
    }
  });

  test("claims no postal address or phone", () => {
    assert.ok(!("address" in organization));
    assert.ok(!("telephone" in organization));
  });
});

const apiDoc = {
  description: "The JSON API.",
  image: "/og/docs/api/image.png",
  lastModified: new Date("2026-09-30T05:52:19Z"),
  title: "API",
  url: "/docs/api",
};

describe("graphs", () => {
  test("the home graph names the organization, the site and the application", () => {
    const types = buildHomeGraph()["@graph"].map((node) => node["@type"]);
    assert.deepEqual(types, ["Organization", "WebSite", "SoftwareApplication", "VideoObject"]);
  });

  test("the home graph's video points at the committed clip and its poster", () => {
    const video = buildVideoObject();
    assert.equal(video.contentUrl, "https://www.dataembed.com/og/og.mp4");
    assert.equal(video.thumbnailUrl, "https://www.dataembed.com/og/og-poster.jpg");
    assert.match(video.duration, /^PT\d+(?:\.\d+)?S$/u);
    assert.match(video.uploadDate, /^\d{4}-\d{2}-\d{2}$/u);
  });

  test("a prose page graph uses the page's schema type", () => {
    const [, page] = buildProsePageGraph(aboutPage)["@graph"];
    assert.equal(page?.["@type"], "AboutPage");
    assert.equal(page?.url, "https://www.dataembed.com/about");
  });

  test("a docs page graph is the organization, a TechArticle and its breadcrumb", () => {
    const types = buildDocPageGraph(apiDoc)["@graph"].map((node) => node["@type"]);
    assert.deepEqual(types, ["Organization", "TechArticle", "BreadcrumbList"]);
  });
});

describe("docs pages", () => {
  test("a TechArticle carries absolute URLs and the page's last change", () => {
    const article = buildTechArticle(apiDoc);
    assert.equal(article.url, "https://www.dataembed.com/docs/api");
    assert.equal(article.image, "https://www.dataembed.com/og/docs/api/image.png");
    assert.equal(article.dateModified, "2026-09-30T05:52:19.000Z");
  });

  test("the breadcrumb runs Home › Docs › page", () => {
    assert.deepEqual(
      buildDocBreadcrumbs(apiDoc).itemListElement.map((item) => [
        item.position,
        item.name,
        item.item,
      ]),
      [
        [1, "Dataembed", "https://www.dataembed.com/"],
        [2, "Docs", "https://www.dataembed.com/docs"],
        [3, "API", "https://www.dataembed.com/docs/api"],
      ],
    );
  });

  test("the docs index's breadcrumb ends at Docs", () => {
    const crumbs = buildDocBreadcrumbs({
      image: "/og/docs/image.png",
      title: "Introduction",
      url: "/docs",
    });
    assert.equal(crumbs.itemListElement.length, 2);
  });
});

describe("serializeJsonLd", () => {
  test("escapes < so a value cannot close the script tag", () => {
    const serialized = serializeJsonLd({ name: "</script><script>" });
    assert.ok(!serialized.includes("<"));
    assert.deepEqual(JSON.parse(serialized), { name: "</script><script>" });
  });
});
