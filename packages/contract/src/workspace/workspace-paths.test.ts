import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  copyTablesHref,
  dataSourceSettingsHref,
  invitationLink,
  isWorkspaceSlug,
  objectHref,
  objectSettingsHref,
  pluginSettingsHref,
  recordHref,
  sameOriginPath,
  settingsHref,
  settingsRootHref,
  sqlHref,
  viewHref,
  workspaceOfPath,
  workspacePath,
} from "./workspace-paths.ts";

describe("isWorkspaceSlug", () => {
  test("takes a name's slug with its six-character suffix", () => {
    for (const slug of ["acme-k3x9q0", "workspace-000000", "sales-ops-k3x9q0", "a-bcdefg"]) {
      assert.equal(isWorkspaceSlug(slug), true, slug);
    }
  });

  test("refuses anything without the suffix, or with other characters", () => {
    for (const segment of [
      "",
      "acme",
      "acme-k3x9q",
      "acme-k3x9q0x",
      "-k3x9q0",
      "acme--k3x9q0",
      "Acme-k3x9q0",
      "acme_k3x9q0",
      "acme-k3x9q0/",
      "api",
      "opengraph-image",
    ]) {
      assert.equal(isWorkspaceSlug(segment), false, segment);
    }
  });
});

describe("workspace paths", () => {
  test("every page sits below the workspace's slug", () => {
    assert.equal(workspacePath("acme-k3x9q0"), "/acme-k3x9q0");
    assert.equal(
      workspacePath("acme-k3x9q0", "/settings/members"),
      "/acme-k3x9q0/settings/members",
    );
    assert.equal(objectHref("acme-k3x9q0", "deals"), "/acme-k3x9q0/objects/deals");
    assert.equal(sqlHref("acme-k3x9q0"), "/acme-k3x9q0/sql");
    assert.equal(settingsRootHref("acme-k3x9q0"), "/acme-k3x9q0/settings");
    assert.equal(settingsHref("acme-k3x9q0", "members"), "/acme-k3x9q0/settings/members");
    assert.equal(objectSettingsHref("acme-k3x9q0", "deals"), "/acme-k3x9q0/settings/objects/deals");
    assert.equal(
      pluginSettingsHref("acme-k3x9q0", "web-search"),
      "/acme-k3x9q0/settings/plugins/web-search",
    );
    assert.equal(
      dataSourceSettingsHref("acme-k3x9q0", "a/b c"),
      "/acme-k3x9q0/settings/data-sources/a%2Fb%20c",
      "an id is one segment, whatever it holds",
    );
    assert.equal(copyTablesHref("acme-k3x9q0"), "/acme-k3x9q0/settings/data-sources?copy");
  });

  test("a record's page escapes its id", () => {
    assert.equal(recordHref("acme-k3x9q0", "people", "42"), "/acme-k3x9q0/objects/people/42");
    assert.equal(
      recordHref("acme-k3x9q0", "orders", '["a","b"]'),
      "/acme-k3x9q0/objects/orders/%5B%22a%22%2C%22b%22%5D",
    );
  });

  test("a view is its object's page naming it", () => {
    assert.equal(viewHref("acme-k3x9q0", "deals", "v1"), "/acme-k3x9q0/objects/deals?view=v1");
    assert.equal(
      viewHref("acme-k3x9q0", "deals", "a&b c"),
      "/acme-k3x9q0/objects/deals?view=a%26b%20c",
    );
  });

  test("a path's workspace is its first segment, when that is a slug", () => {
    assert.equal(workspaceOfPath("/acme-k3x9q0"), "acme-k3x9q0");
    assert.equal(workspaceOfPath("/acme-k3x9q0/objects/deals/42"), "acme-k3x9q0");
    assert.equal(workspaceOfPath("/docs/agents"), null);
    assert.equal(workspaceOfPath("/"), null);
    assert.equal(workspaceOfPath("/workspaces"), null);
  });
});

describe("invitationLink", () => {
  test("points at the invitation page on the given origin", () => {
    assert.equal(
      invitationLink("https://app.example.com", "inv_123"),
      "https://app.example.com/invite/inv_123",
    );
  });

  test("keeps an odd id inside its path segment", () => {
    assert.equal(
      invitationLink("http://localhost:3000", "a/b?c"),
      "http://localhost:3000/invite/a%2Fb%3Fc",
    );
  });
});

describe("sameOriginPath", () => {
  test("keeps a path of this origin, normalized", () => {
    assert.equal(
      sameOriginPath("/acme-k3x9q0/objects/deals?view=1#top"),
      "/acme-k3x9q0/objects/deals?view=1#top",
    );
    assert.equal(sameOriginPath("/acme-k3x9q0/./objects/../objects"), "/acme-k3x9q0/objects");
  });

  test("refuses any path that leaves it, however it is spelled", () => {
    for (const path of [
      "//evil.com",
      "/\\evil.com",
      "/\t/evil.com",
      "/.//evil.com",
      "https://evil.com",
      "deals",
      "",
    ]) {
      assert.equal(sameOriginPath(path), null, path);
    }
  });
});
