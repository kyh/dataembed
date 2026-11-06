import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { EMPTY_PAGE_CONTEXT } from "@repo/plugin-sdk/app";

import {
  describeTurnContext,
  MAX_CONTEXT_RECORD_IDS,
  MAX_CONTEXT_SECTIONS,
  toTurnContext,
} from "./turn-context";

const companies = { labelPlural: "Companies", labelSingular: "Company" };

describe("toTurnContext", () => {
  test("sends only the path on a page without an object", () => {
    assert.deepEqual(toTurnContext(EMPTY_PAGE_CONTEXT, "/acme-k3x9q0"), {
      currentPage: { path: "/acme-k3x9q0" },
    });
  });

  test("names the object, view and selection of a grid", () => {
    const context = {
      ...EMPTY_PAGE_CONTEXT,
      objectId: "obj-1",
      objectSlug: "companies",
      selectedRecordIds: ["1", "2"],
      viewId: "view-1",
    };
    assert.deepEqual(toTurnContext(context, "/acme-k3x9q0/objects/companies"), {
      currentPage: {
        object: "companies",
        path: "/acme-k3x9q0/objects/companies",
        selectedRecordCount: 2,
        selectedRecordIds: ["1", "2"],
        viewId: "view-1",
      },
    });
  });

  test("caps a large selection but keeps its full count", () => {
    const ids = Array.from({ length: 120 }, (_, index) => String(index));
    const turn = toTurnContext({ ...EMPTY_PAGE_CONTEXT, selectedRecordIds: ids }, null);
    assert.deepEqual(turn, {
      currentPage: {
        selectedRecordCount: 120,
        selectedRecordIds: ids.slice(0, MAX_CONTEXT_RECORD_IDS),
      },
    });
  });

  test("names the open record of a record page", () => {
    const context = { ...EMPTY_PAGE_CONTEXT, objectSlug: "deals", recordId: "42" };
    assert.deepEqual(toTurnContext(context, "/acme-k3x9q0/objects/deals/42"), {
      currentPage: { object: "deals", path: "/acme-k3x9q0/objects/deals/42", recordId: "42" },
    });
  });

  test("names the kind of page and the sections it shows, in order", () => {
    const context = {
      ...EMPTY_PAGE_CONTEXT,
      objectSlug: "deals",
      page: "record" as const,
      recordId: "42",
      sections: ["core-record/fields", "core-record/related", "core-record/activity"],
    };
    assert.deepEqual(toTurnContext(context, null), {
      currentPage: {
        object: "deals",
        page: "record",
        recordId: "42",
        sections: ["core-record/fields", "core-record/related", "core-record/activity"],
      },
    });
    assert.deepEqual(toTurnContext({ ...EMPTY_PAGE_CONTEXT, page: "home" }, "/acme-k3x9q0"), {
      currentPage: { page: "home", path: "/acme-k3x9q0" },
    });
  });

  test("caps a long list of sections but keeps its full count", () => {
    const sections = Array.from({ length: 45 }, (_, index) => `plugin/section-${index}`);
    const turn = toTurnContext({ ...EMPTY_PAGE_CONTEXT, page: "home", sections }, null);
    assert.deepEqual(turn, {
      currentPage: {
        page: "home",
        sectionCount: 45,
        sections: sections.slice(0, MAX_CONTEXT_SECTIONS),
      },
    });
  });
});

describe("describeTurnContext", () => {
  test("reads as the object, its selection or its record", () => {
    assert.equal(describeTurnContext(EMPTY_PAGE_CONTEXT, null), null);
    assert.equal(describeTurnContext(EMPTY_PAGE_CONTEXT, companies), "Companies");
    assert.equal(
      describeTurnContext({ ...EMPTY_PAGE_CONTEXT, selectedRecordIds: ["1", "2", "3"] }, companies),
      "Companies · 3 selected",
    );
    assert.equal(
      describeTurnContext({ ...EMPTY_PAGE_CONTEXT, recordId: "9" }, companies),
      "This company",
    );
  });
});
