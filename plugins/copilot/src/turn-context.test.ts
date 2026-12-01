import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PageContext } from "@repo/plugin-sdk/app";
import { NO_PAGE } from "@repo/plugin-sdk/app";

import {
  describeTurnContext,
  MAX_CONTEXT_RECORD_IDS,
  MAX_CONTEXT_SECTIONS,
  toTurnContext,
} from "./turn-context.ts";

const companiesPage = (selectedRecordIds: readonly string[]) =>
  ({
    objectSlug: "companies",
    page: "object",
    selectedRecordIds,
    viewId: "view-1",
  }) satisfies PageContext;

const DEAL_PAGE: PageContext = {
  objectSlug: "deals",
  page: "record",
  recordId: "42",
  sections: ["core-record/fields", "core-record/related", "core-record/activity"],
};

const homePage = (sections: readonly string[]) =>
  ({ page: "home", sections }) satisfies PageContext;

describe("toTurnContext", () => {
  test("sends only the path where no page publishes", () => {
    assert.deepEqual(toTurnContext(NO_PAGE, "/acme-k3x9q0/settings"), {
      currentPage: { path: "/acme-k3x9q0/settings" },
    });
  });

  test("names the object, view and selection of a grid", () => {
    assert.deepEqual(toTurnContext(companiesPage(["1", "2"]), "/acme-k3x9q0/objects/companies"), {
      currentPage: {
        object: "companies",
        page: "object",
        path: "/acme-k3x9q0/objects/companies",
        selectedRecordCount: 2,
        selectedRecordIds: ["1", "2"],
        viewId: "view-1",
      },
    });
    assert.deepEqual(toTurnContext(companiesPage([]), "/acme-k3x9q0/objects/companies"), {
      currentPage: {
        object: "companies",
        page: "object",
        path: "/acme-k3x9q0/objects/companies",
        viewId: "view-1",
      },
    });
  });

  test("caps a large selection but keeps its full count", () => {
    const ids = Array.from({ length: 120 }, (_, index) => String(index));
    const { currentPage } = toTurnContext(companiesPage(ids), "/acme-k3x9q0/objects/companies");
    assert.deepEqual(currentPage, {
      object: "companies",
      page: "object",
      path: "/acme-k3x9q0/objects/companies",
      selectedRecordCount: 120,
      selectedRecordIds: ids.slice(0, MAX_CONTEXT_RECORD_IDS),
      viewId: "view-1",
    });
  });

  test("names the open record and the sections it shows, in order", () => {
    assert.deepEqual(toTurnContext(DEAL_PAGE, "/acme-k3x9q0/objects/deals/42"), {
      currentPage: {
        object: "deals",
        page: "record",
        path: "/acme-k3x9q0/objects/deals/42",
        recordId: "42",
        sections: ["core-record/fields", "core-record/related", "core-record/activity"],
      },
    });
  });

  test("names home and its sections, capping a long list but keeping its full count", () => {
    assert.deepEqual(toTurnContext(homePage(["core-home/objects"]), "/acme-k3x9q0"), {
      currentPage: { page: "home", path: "/acme-k3x9q0", sections: ["core-home/objects"] },
    });
    const sections = Array.from({ length: 45 }, (_, index) => `plugin/section-${index}`);
    assert.deepEqual(toTurnContext(homePage(sections), "/acme-k3x9q0"), {
      currentPage: {
        page: "home",
        path: "/acme-k3x9q0",
        sectionCount: 45,
        sections: sections.slice(0, MAX_CONTEXT_SECTIONS),
      },
    });
    assert.deepEqual(toTurnContext(homePage([]), "/acme-k3x9q0"), {
      currentPage: { page: "home", path: "/acme-k3x9q0" },
    });
  });
});

describe("describeTurnContext", () => {
  const objects = [
    { labelPlural: "Companies", labelSingular: "Company", slug: "companies" },
    { labelPlural: "People", labelSingular: "Person", slug: "people" },
  ];

  test("says nothing where no object is on the page, or one the list doesn't have", () => {
    assert.equal(describeTurnContext(NO_PAGE, objects), null);
    assert.equal(describeTurnContext(homePage(["core-home/objects"]), objects), null);
    assert.equal(describeTurnContext(DEAL_PAGE, objects), null);
  });

  test("reads as the object, its selection or its record", () => {
    assert.equal(describeTurnContext(companiesPage([]), objects), "Companies");
    assert.equal(
      describeTurnContext(companiesPage(["1", "2", "3"]), objects),
      "Companies · 3 selected",
    );
    assert.equal(
      describeTurnContext(
        { objectSlug: "companies", page: "record", recordId: "9", sections: [] },
        objects,
      ),
      "This company",
    );
  });
});
