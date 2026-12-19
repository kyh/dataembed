import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { SelectOption } from "@repo/contract/field/field-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { fields as fieldTable } from "@repo/db/drizzle-schema";

import { undoActivity } from "../activity/activity.ts";
import { getObject } from "../object/objects.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { backendOf, waiterOn } from "../testing/row-locks.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { updateField } from "./fields.ts";

const COUNTRIES = Array.from({ length: 250 }, (_, index) => `c${index}`);

const FIXTURE = (S: string) => `
CREATE TYPE ${S}.tier AS ENUM ('free', 'pro');
CREATE TYPE ${S}.country AS ENUM (${COUNTRIES.map((value) => `'${value}'`).join(", ")});
CREATE TABLE ${S}.customers (
  id int PRIMARY KEY,
  name text NOT NULL,
  status text CHECK (status IN ('active', 'churned')),
  tier ${S}.tier,
  tiers ${S}.tier[],
  country ${S}.country,
  tags text[]
);
`;

const EXTRA: SelectOption = { color: "gray", label: "Extra", value: "extra" };
const VIP: SelectOption = { color: "blue", label: "VIP", value: "vip" };

const relabelled = (options: readonly SelectOption[]) =>
  options.map((option) => ({ ...option, label: option.label.toUpperCase() }));

describe("field settings", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  const fieldOf = async (column: string) => {
    const { fields } = await getObject(fixture.owner.workspace, "customers");
    const found = fields.find((field) => field.sourceColumn === column);
    assert.ok(found, column);

    return { options: found.config.options ?? [], type: found.type };
  };

  const setOptions = async (column: string, options: SelectOption[]) =>
    await updateField(fixture.owner.workspace, {
      field: column,
      config: { options },
      object: "customers",
    });

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("an enum's and a CHECK list's options are relabelled, never added to", async () => {
    await runInOrder(["tier", "tiers", "status"], async (column) => {
      const { options, type } = await fieldOf(column);
      assert.equal(type, column === "tiers" ? "multi_select" : "select", column);
      await setOptions(column, relabelled(options));
      const saved = await fieldOf(column);
      assert.deepEqual(saved.options, relabelled(options), column);
      await assert.rejects(
        setOptions(column, [...options, EXTRA]),
        hasCode("BAD_REQUEST", /come from the database/u),
        column,
      );
    });
  });

  test("a text array's options are people's: added to, then added to again", async () => {
    const tags = await fieldOf("tags");
    assert.equal(tags.type, "multi_select");
    await setOptions("tags", [EXTRA]);
    await setOptions("tags", [EXTRA, VIP]);
    const saved = await fieldOf("tags");
    assert.deepEqual(saved.options, [EXTRA, VIP]);
  });

  test("an enum with more labels than an input may list keeps them through a config change", async () => {
    const country = await fieldOf("country");
    assert.equal(country.options.length, COUNTRIES.length);

    const { field } = await updateField(fixture.owner.workspace, {
      field: "country",
      config: { ai: { prompt: "The country {{name}} is based in" } },
      object: "customers",
    });

    assert.equal(field.config.ai?.prompt, "The country {{name}} is based in");
    assert.deepEqual(
      field.config.options?.map((option) => option.value),
      COUNTRIES,
    );
  });

  test("a patch merges onto the field as it is once locked, keeping a change made meanwhile", async () => {
    const { fields } = await getObject(fixture.owner.workspace, "customers");
    const tags = fields.find((field) => field.sourceColumn === "tags");
    assert.ok(tags);

    const { prompting } = await db.transaction(async (tx) => {
      await tx
        .update(fieldTable)
        .set({ config: { options: [VIP] }, hidden: true })
        .where(eq(fieldTable.id, tags.id));

      const prompt = updateField(fixture.owner.workspace, {
        field: "tags",
        config: { ai: { prompt: "Tags for {{name}}" } },
        object: "customers",
      });

      await waiterOn(await backendOf(tx));

      return { prompting: prompt };
    });

    const { activityIds, field: saved } = await prompting;
    assert.deepEqual(saved.config.options, [VIP]);
    assert.equal(saved.config.ai?.prompt, "Tags for {{name}}");
    assert.equal(saved.hidden, true);
    const logged = await db.query.activity.findMany({ where: { id: { in: activityIds } } });
    assert.deepEqual(
      logged.map((entry) => ("after" in entry.payload ? Object.keys(entry.payload.after) : [])),
      [["config"]],
    );
  });

  test("a field shows as another type of its column's own family, and undo shows it as before", async () => {
    const { activityIds } = await updateField(fixture.owner.workspace, {
      field: "name",
      object: "customers",
      type: "email",
    });

    const shown = await fieldOf("name");

    assert.equal(shown.type, "email");

    await assert.rejects(
      updateField(fixture.owner.workspace, { field: "name", object: "customers", type: "number" }),
      hasCode("BAD_REQUEST"),
    );

    await undoActivity(fixture.owner.workspace, { activityIds });
    const undone = await fieldOf("name");

    assert.equal(undone.type, "text");
  });
});
