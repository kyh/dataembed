import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { askFilterInput } from "@repo/contract/view/view-schema";
import { db } from "@repo/db/drizzle-client";
import type { Fact } from "eve/events";

import { undoActivity } from "../activity/activity";
import { budgetSpent } from "../agent/eve-agent";
import type { AgentRuntime } from "../agent/runtime";
import { BUDGET_HOOK } from "../agent/thread-events";
import { aiUsage } from "../ai/usage";
import { getObject } from "../object/objects";
import { setPluginEnabled } from "../plugin/runtime";
import { fakeEveRuntime } from "../testing/agent-sessions";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { eveAuthOf, replyLines } from "../testing/fake-agent-platform";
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
  const eve = fakeEveRuntime();

  const workspace = () => fixture.owner.workspace;

  const ask = (request: string, runtime: AgentRuntime | null = eve.runtime) =>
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

  test("the model reads the fields and the request, never a record's value", async () => {
    const sent: string[] = [];

    eve.platform.respond((message, turnId) => {
      sent.push(message.text);

      return replyLines(UNANSWERABLE, turnId);
    });

    await assert.rejects(ask("won deals over 100, biggest first"), hasCode("BAD_REQUEST"));
    const [message = ""] = sent;
    assert.match(message, /"slug":"stage"/u);
    assert.match(message, /"options":\["lead","won","lost"\]/u);
    assert.match(message, /won deals over 100, biggest first/u);
    assert.doesNotMatch(message, /Secret Corp|Hidden Ltd/u);
  });

  test("its answer replaces the view's filter and sort for the asker alone, and one undo puts them back", async () => {
    eve.platform.respond((_message, turnId) => replyLines(`Here you go:\n${ANSWER}`, turnId));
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

  test("its spend is metered as a filter's, in ai_spend", async () => {
    const rows = await db.query.agentSession.findMany({
      where: { kind: "filter", organizationId: workspace().organizationId },
    });

    const [row] = rows;
    assert.ok(row, "a filter session");
    assert.equal(row.budgetCents, 10);
    await budgetSpent(
      eveAuthOf({
        agentSessionId: row.id,
        eveSessionNumber: row.eveSessionNumber,
        organizationId: row.organizationId,
        userId: workspace().userId,
      }),
      0.03,
    );
    const usage = await aiUsage(workspace());
    assert.equal(usage.byKind.find((kind) => kind.kind === "filter")?.costCents, 3);
  });

  test("refused when AI is off, the copilot is off, or the budget ran out; an unanswerable request says why", async () => {
    await assert.rejects(ask("anything", null), hasCode("PRECONDITION_FAILED", /isn't available/u));

    const stoppedAtBudget: Fact[] = [
      {
        data: { cause: { hook: BUDGET_HOOK }, outcome: "cancelled", turnId: "turn_f" },
        type: "turn.settled",
      },
    ];

    eve.platform.respond(() => [stoppedAtBudget]);
    await assert.rejects(ask("anything"), hasCode("PRECONDITION_FAILED", /AI budget/u));

    eve.platform.respond((_message, turnId) =>
      replyLines(
        JSON.stringify({
          conditions: [],
          join: "and",
          sorts: [],
          unanswerable: "No field holds a city.",
        }),
        turnId,
      ),
    );
    await assert.rejects(ask("deals in Berlin"), hasCode("BAD_REQUEST", /No field holds a city/u));

    eve.platform.respond((_message, turnId) =>
      replyLines("I think you want the big ones.", turnId),
    );
    await assert.rejects(ask("big ones"), hasCode("BAD_REQUEST", /wasn't a filter/u));

    await setPluginEnabled(workspace(), { enabled: false, pluginId: "copilot" });
    await assert.rejects(ask("anything"), hasCode("PRECONDITION_FAILED"));
    await setPluginEnabled(workspace(), { enabled: true, pluginId: "copilot" });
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
