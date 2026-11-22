import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { askFilterInput } from "@repo/contract/view/view-schema";

import { undoActivity } from "../activity/activity";
import type { OneShotRuntime } from "../ai/one-shot";
import { aiUsage } from "../ai/usage";
import { getObject } from "../object/objects";
import { setPluginEnabled } from "../plugin/runtime";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { oneShotModels, TEST_CALL_CENTS } from "../testing/one-shot-models";
import { closeTestPools } from "../testing/workspace.fixture";
import { askFilter, parseFilterAnswer } from "./ask-filter";
import { createView } from "./views";

const FIXTURE = (S: string) => `
CREATE TYPE ${S}.stage AS ENUM ('lead', 'won', 'lost');
CREATE TABLE ${S}.deals (
  id int PRIMARY KEY,
  title text NOT NULL,
  amount numeric,
  stage ${S}.stage
);
INSERT INTO ${S}.deals VALUES (1, 'Secret Corp renewal', 500, 'won'), (2, 'Hidden Ltd', 50, 'lead');
`;

const ANSWER = JSON.stringify({
  conditions: [
    { attributeId: "stage", operator: "eq", value: "won" },
    { attributeId: "amount", operator: "gte", value: "100" },
  ],
  join: "and",
  sorts: [{ attributeId: "amount", direction: "desc" }],
});

const UNANSWERABLE = JSON.stringify({ conditions: [], unanswerable: "Not in this test." });

describe("Ask AI filter", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let deals: ObjectWithSchema;
  const models = oneShotModels();

  const workspace = () => fixture.owner.workspace;

  const ask = (request: string, runtime: OneShotRuntime | null = models.runtime) =>
    askFilter(
      runtime,
      workspace(),
      askFilterInput.parse({ object: "deals", request, view: "Everything" }),
    );

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    deals = await getObject(workspace(), "deals");
    await createView(workspace(), {
      config: {
        columns: [],
        filter: { conditions: [], join: "and" },
        rowHeight: "short",
        sorts: [],
      },
      name: "Everything",
      object: "deals",
      type: "table",
    });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("the model reads the fields, the request and today, never a record's value", async () => {
    models.respond(() => UNANSWERABLE);

    await assert.rejects(ask("won deals over 100, biggest first"), hasCode("BAD_REQUEST"));
    const [asked] = models.asked;
    assert.equal(asked?.feature, "filter");
    assert.match(asked.prompt, /"slug":"stage"/u);
    assert.match(asked.prompt, /"options":\["lead","won","lost"\]/u);
    assert.match(asked.prompt, /<request>\nwon deals over 100, biggest first\n<\/request>/u);
    assert.match(asked.instructions, /^Today is \d{4}-\d{2}-\d{2} \(UTC\)/mu);
    assert.doesNotMatch(`${asked.instructions}\n${asked.prompt}`, /Secret Corp|Hidden Ltd/u);
  });

  test("its answer replaces the view's filter and sort for the asker alone, and one undo puts them back", async () => {
    models.respond(() => `Here you go:\n${ANSWER}`);
    const { activityIds, view } = await ask("won deals over 100, biggest first");
    const stage = deals.attributes.find((attribute) => attribute.slug === "stage")?.id;

    assert.deepEqual(
      view.config.filter.conditions.map((condition) =>
        "attributeId" in condition ? condition.attributeId : null,
      ),
      [stage, deals.attributes.find((attribute) => attribute.slug === "amount")?.id],
    );
    assert.deepEqual(view.mine.toSorted(), ["filter", "sorts"], "Just me");
    assert.ok(activityIds.length > 0);

    const { views } = await getObject(workspace(), "deals");
    const stored = views.find((candidate) => candidate.name === "Everything");
    assert.equal(stored?.config.filter.conditions.length, 2);

    await undoActivity(workspace(), { activityIds });
    const { views: undone } = await getObject(workspace(), "deals");
    const back = undone.find((candidate) => candidate.name === "Everything");
    assert.deepEqual(back?.config.filter.conditions, []);
    assert.deepEqual(back?.config.sorts, []);
  });

  test("each call's cost is metered as a filter's, in ai_spend, answered or not", async () => {
    const usage = await aiUsage(workspace());
    const filters = usage.byFeature.find((row) => row.feature === "filter");

    assert.deepEqual(filters, {
      costCents: Math.round(models.asked.length * TEST_CALL_CENTS),
      feature: "filter",
      uses: models.asked.length,
    });
  });

  test("refused when AI is off or the copilot is off; an unanswerable or unreadable answer says why", async () => {
    await assert.rejects(ask("anything", null), hasCode("PRECONDITION_FAILED", /isn't available/u));

    models.respond(() =>
      JSON.stringify({
        conditions: [],
        join: "and",
        sorts: [],
        unanswerable: "No field holds a city.",
      }),
    );
    await assert.rejects(ask("deals in Berlin"), hasCode("BAD_REQUEST", /No field holds a city/u));

    models.respond(() => "I think you want the big ones.");
    await assert.rejects(ask("big ones"), hasCode("BAD_REQUEST", /wasn't a filter/u));

    const asked = models.asked.length;
    await setPluginEnabled(workspace(), { enabled: false, pluginId: "copilot" });
    await assert.rejects(ask("anything"), hasCode("PRECONDITION_FAILED"));
    await setPluginEnabled(workspace(), { enabled: true, pluginId: "copilot" });
    assert.equal(models.asked.length, asked, "nothing asked of the model");
  });
});

test("an answer parses from the reply's JSON, its sorts optional", () => {
  assert.equal(parseFilterAnswer('{"conditions":[]}').kind, "answer");
  assert.equal(parseFilterAnswer("no json here").kind, "unreadable");
  assert.equal(parseFilterAnswer('{"conditions":[{"attributeId":"a"}]}').kind, "unreadable");
  assert.deepEqual(parseFilterAnswer('{"conditions":[],"unanswerable":"No."}'), {
    kind: "unanswerable",
    reason: "No.",
  });
});
