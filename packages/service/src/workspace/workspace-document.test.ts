import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { BASE_THEME } from "@repo/contract/theme/resolve-theme";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { createViewInput } from "@repo/contract/view/view-schema";
import type { WorkspaceDocument } from "@repo/contract/workspace/workspace-document";
import { db } from "@repo/db/drizzle-client";

import { listActivity, undoActivity } from "../activity/activity.ts";
import { updateField } from "../field/fields.ts";
import { getObject, updateObject } from "../object/objects.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
} from "../testing/workspace.fixture.ts";
import { createView } from "../view/views.ts";
import { setupWorkspace } from "./workspace-context.ts";
import {
  applyWorkspaceDocument,
  exportWorkspaceDocument,
  installWorkspaceDocument,
} from "./workspace-document.ts";

const SOFTWARE_PEOPLE = {
  field: "company",
  operator: "eq",
  related: "industry",
  value: "software",
};

const MISSING_FIELDS: readonly JsonObject[] = [
  { field: "nope", label: "Nope", object: "companies" },
  { field: "nope", object: "companies" },
];

const domainOf = async (workspace: TestWorkspace) => {
  const { fields, object, views } = await getObject(workspace.workspace, "companies");
  const domain = fields.find(({ slug }) => slug === "domain");
  assert.ok(domain !== undefined, "companies has a domain field");

  return {
    biggest: views.filter(({ name }) => name === "Biggest").length,
    shown: { icon: object.icon, label: domain.label, type: domain.type },
  };
};

describe("the workspace document", { skip: dbSuiteSkip }, () => {
  let from: TestWorkspace;
  let to: TestWorkspace;
  let document: WorkspaceDocument;

  before(async () => {
    from = await createTestWorkspace("Ana");
    to = await createTestWorkspace("Bo");
    await connectSalesDemo(from.workspaceId);
    await connectSalesDemo(to.workspaceId);

    await updateObject(from.workspace, { icon: "store", object: "companies" });
    await updateField(from.workspace, {
      field: "domain",
      label: "Website",
      object: "companies",
      type: "text",
    });
    await createView(
      from.workspace,
      createViewInput.parse({
        config: { sorts: [{ direction: "desc", field: "employees" }] },
        name: "Biggest",
        object: "companies",
      }),
    );

    await createView(
      from.workspace,
      createViewInput.parse({
        config: { filter: { conditions: [SOFTWARE_PEOPLE], join: "and" } },
        name: "In software",
        object: "people",
      }),
    );

    document = await exportWorkspaceDocument(from.workspace);
  });

  after(async () => {
    await from.remove();
    await to.remove();
    await closeTestPools();
  });

  test("exports everyone's setup by slug, in the current format", () => {
    assert.equal(document.format, 1);
    assert.equal(document.objects?.find(({ object }) => object === "companies")?.icon, "store");

    const domain = document.fields?.find(
      ({ field, object }) => object === "companies" && field === "domain",
    );

    assert.equal(domain?.label, "Website");
    assert.equal(domain?.type, "text");

    const biggest = document.views?.find(({ name }) => name === "Biggest");
    assert.deepEqual(biggest?.config?.sorts, [{ direction: "desc", field: "employees" }]);
    assert.ok(
      document.views?.some(({ name, object }) => object === "deals" && name === "Pipeline") ===
        true,
      "the demo's own view comes along",
    );
  });

  test("installs on another workspace, twice without duplicates; undo keeps only the new view", async () => {
    const original = await domainOf(to);
    assert.equal(original.shown.type, "url");

    const { activityIds } = await installWorkspaceDocument(to.workspace, { document });
    assert.ok(activityIds.length > 0);
    assert.deepEqual(await domainOf(to), {
      biggest: 1,
      shown: { icon: "store", label: "Website", type: "text" },
    });

    await installWorkspaceDocument(to.workspace, { document });
    const again = await domainOf(to);
    assert.equal(again.biggest, 1);

    await undoActivity(to.workspace, { activityIds });
    assert.deepEqual(await domainOf(to), { biggest: 1, shown: original.shown });
  });

  test("a filter on a related field travels by slug and points at the other workspace's own field", async () => {
    const exported = document.views?.find(({ name }) => name === "In software");
    assert.deepEqual(exported?.config?.filter?.conditions, [SOFTWARE_PEOPLE]);

    await installWorkspaceDocument(to.workspace, { document });
    const companies = await getObject(to.workspace, "companies");
    const people = await getObject(to.workspace, "people");
    const industry = companies.fields.find(({ slug }) => slug === "industry");
    const company = people.fields.find(({ slug }) => slug === "company");
    const installed = people.views.find(({ name }) => name === "In software");

    assert.deepEqual(installed?.config.filter.conditions, [
      { ...SOFTWARE_PEOPLE, field: company?.id, related: industry?.id },
    ]);
  });

  test("a step that fails leaves nothing of the document behind", async () => {
    const original = await domainOf(to);

    await assert.rejects(
      installWorkspaceDocument(to.workspace, {
        document: {
          format: 1,
          objects: [{ icon: "briefcase", object: "companies" }],
          theme: "no-such-plugin/no-such-theme",
        },
      }),
      hasCode("BAD_REQUEST"),
    );

    assert.deepEqual(await domainOf(to), original);
  });

  test("a field the workspace lacks refuses the whole document, even one only listed", async () => {
    const original = await domainOf(to);

    await runInOrder(MISSING_FIELDS, async (missing) => {
      await assert.rejects(
        installWorkspaceDocument(to.workspace, {
          document: {
            fields: [missing],
            format: 1,
            objects: [{ icon: "briefcase", object: "companies" }],
          },
        }),
        hasCode("BAD_REQUEST"),
      );
    });

    assert.deepEqual(await domainOf(to), original);
  });

  test("a template's slots bind to the workspace's own names", async () => {
    await installWorkspaceDocument(to.workspace, {
      bindings: { company: "companies", "company.domain": "domain" },
      document: {
        fields: [
          { field: { $field: "company.domain" }, label: "Site", object: { $object: "company" } },
        ],
        format: 1,
      },
    });

    const { shown } = await domainOf(to);
    assert.equal(shown.label, "Site");
  });

  test("setup nobody asked for by name applies the whole document, and logs none of it", async () => {
    const setUp = await createTestWorkspace("Cy");

    try {
      await connectSalesDemo(setUp.workspaceId);
      const { entries: logged } = await listActivity(setUp.workspace, { limit: 50 });

      const { activityIds } = await db.transaction(
        async (tx) =>
          await applyWorkspaceDocument(tx, setupWorkspace(setUp.workspaceId), {
            document: { ...document, frame: "editor", theme: BASE_THEME.id },
          }),
      );

      assert.deepEqual(activityIds, []);
      const { entries: still } = await listActivity(setUp.workspace, { limit: 50 });
      assert.deepEqual(still, logged);

      assert.deepEqual(await exportWorkspaceDocument(setUp.workspace), {
        ...document,
        frame: "editor",
        theme: BASE_THEME.id,
      });
    } finally {
      await setUp.remove();
    }
  });

  test("setup keeps what everyone already has, since nothing would undo it", async () => {
    const manifest = {
      description: "A look.",
      icon: "palette",
      id: "ws-kept",
      name: "Theirs",
      themes: [{ id: "dusk", theme: { radius: 0 }, title: "Dusk" }],
    };

    await installWorkspaceDocument(to.workspace, {
      document: { format: 1, plugins: [manifest], theme: "ws-kept/dusk" },
    });

    const theirs = await exportWorkspaceDocument(to.workspace);
    assert.equal(theirs.theme, "ws-kept/dusk");

    await db.transaction(
      async (tx) =>
        await applyWorkspaceDocument(tx, setupWorkspace(to.workspaceId), {
          document: {
            format: 1,
            plugins: [{ ...manifest, name: "Ours" }],
            theme: BASE_THEME.id,
          },
        }),
    );

    assert.deepEqual(await exportWorkspaceDocument(to.workspace), theirs);
  });
});
