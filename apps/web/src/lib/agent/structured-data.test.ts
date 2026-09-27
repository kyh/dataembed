import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { aboutPage } from "./site-pages";
import {
  buildHomeGraph,
  buildOrganization,
  buildProsePageGraph,
  serializeJsonLd,
} from "./structured-data";

describe("buildOrganization", () => {
  const organization = buildOrganization();

  test("carries the identity fields an agent resolves an entity by", () => {
    assert.equal(organization.name, "Dataembed");
    assert.equal(organization.url, "https://www.dataembed.com");
    assert.deepEqual(organization.sameAs, [
      "https://github.com/kyh/dataembed",
      "https://x.com/kaiyuhsu",
    ]);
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

describe("graphs", () => {
  test("the home graph names the organization, the site and the application", () => {
    const types = buildHomeGraph()["@graph"].map((node) => node["@type"]);
    assert.deepEqual(types, ["Organization", "WebSite", "SoftwareApplication"]);
  });

  test("a prose page graph uses the page's schema type", () => {
    const [, page] = buildProsePageGraph(aboutPage)["@graph"];
    assert.equal(page?.["@type"], "AboutPage");
    assert.equal(page?.url, "https://www.dataembed.com/about");
  });
});

describe("serializeJsonLd", () => {
  test("escapes < so a value cannot close the script tag", () => {
    const serialized = serializeJsonLd({ name: "</script><script>" });
    assert.ok(!serialized.includes("<"));
    assert.deepEqual(JSON.parse(serialized), { name: "</script><script>" });
  });
});
