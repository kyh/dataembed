import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, aiSpend } from "@repo/db/drizzle-schema";

import { AGENT_UNAVAILABLE_MESSAGE } from "../agent/availability.ts";
import { AGENT_MODEL, setAgentModel } from "../ai/models.ts";
import { quickModel } from "../ai/one-shot.ts";
import { aiUsage } from "../ai/usage.ts";
import { setPluginEnabled } from "../plugin/plugins.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import {
  CHOSEN_TEST_MODEL,
  oneShotModels,
  TEST_CALL_CENTS,
  TEST_CATALOG,
} from "../testing/one-shot-models.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { answerSql, assistSql } from "./sql-assist.ts";

const FIXTURE = (S: string) => `CREATE TABLE ${S}.deals (id int PRIMARY KEY, name text);`;

describe("answerSql", () => {
  test("takes off a fence the model was told to leave out, keeping a completion's leading space", () => {
    assert.equal(answerSql("```sql\nSELECT 1\n```", "edit"), "SELECT 1");
    assert.equal(answerSql("  SELECT 2  \n", "fix"), "SELECT 2");
    assert.equal(answerSql(" FROM deals\n", "complete"), " FROM deals");
  });
});

describe("sql.assist", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let models: ReturnType<typeof oneShotModels>;

  const workspace = () => fixture.owner.workspace;

  const ask = async (instruction = "only the first ten") =>
    await assistSql(models.runtime, workspace(), {
      dataSource: fixture.dataSourceId,
      task: { instruction, kind: "edit", sql: `SELECT * FROM ${fixture.S}.deals` },
    });

  const spentOn = async (feature: string) => {
    const usage = await aiUsage(workspace());

    return usage.byFeature.find((row) => row.feature === feature);
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  beforeEach(() => {
    models = oneShotModels();
    models.respond(() => "```sql\nSELECT * FROM deals LIMIT 10\n```");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("an edit is one call on the workspace's model, reading the schema and the request, with no session", async () => {
    const { sql } = await ask();
    assert.equal(sql, "SELECT * FROM deals LIMIT 10");

    const [asked] = models.asked;
    assert.equal(models.asked.length, 1);
    assert.equal(asked?.feature, "sql_edit");
    assert.equal(asked.modelId, AGENT_MODEL);
    assert.match(asked.instructions, /deals \((?:id, name|name, id)\)/u);
    assert.match(asked.prompt, /<request>\nonly the first ten\n<\/request>/u);

    const sessions = await db
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(eq(agentSessions.workspaceId, workspace().workspaceId));

    assert.deepEqual(sessions, []);
  });

  test("a completion runs on the quick model with the text either side of the caret, its leading space kept", async () => {
    models.respond(() => " FROM deals");

    const { sql } = await assistSql(models.runtime, workspace(), {
      dataSource: fixture.dataSourceId,
      task: { after: "\nLIMIT 5", before: "SELECT *", kind: "complete" },
    });

    assert.equal(sql, " FROM deals");
    const asked = models.asked.at(-1);
    assert.equal(asked?.feature, "sql_complete");
    assert.equal(asked.modelId, quickModel().id);
    assert.match(asked.prompt, /<before_caret>\nSELECT \*\n<\/before_caret>/u);
    assert.match(asked.prompt, /<after_caret>\n\nLIMIT 5\n<\/after_caret>/u);
  });

  test("a fix runs on the model the workspace chose, with the error Postgres gave", async () => {
    await setAgentModel(workspace(), CHOSEN_TEST_MODEL, TEST_CATALOG);

    try {
      await assistSql(models.runtime, workspace(), {
        dataSource: fixture.dataSourceId,
        task: { error: 'column "nme" does not exist', kind: "fix", sql: "SELECT nme FROM deals" },
      });
    } finally {
      await setAgentModel(workspace(), null, TEST_CATALOG);
    }

    const asked = models.asked.at(-1);
    assert.equal(asked?.feature, "sql_fix");
    assert.equal(asked.modelId, CHOSEN_TEST_MODEL);
    assert.match(asked.prompt, /<error>\ncolumn "nme" does not exist\n<\/error>/u);
  });

  test("each call's cost is the workspace's AI use, under its feature, priced from the listing", async () => {
    await ask();
    await ask();

    const rows = await db
      .select({ agentSessionId: aiSpend.agentSessionId, cents: aiSpend.cents })
      .from(aiSpend)
      .where(
        and(eq(aiSpend.workspaceId, workspace().workspaceId), eq(aiSpend.feature, "sql_edit")),
      );

    assert.ok(rows.length >= 2);
    assert.ok(rows.every((row) => row.agentSessionId === null && row.cents === TEST_CALL_CENTS));
    assert.deepEqual(await spentOn("sql_edit"), {
      costCents: Math.round(rows.length * TEST_CALL_CENTS),
      feature: "sql_edit",
      uses: rows.length,
    });
  });

  test("with AI off, or the copilot plugin off, it's refused before the model is asked", async () => {
    const asked = models.asked.length;

    await assert.rejects(
      assistSql(null, workspace(), {
        dataSource: fixture.dataSourceId,
        task: { after: "", before: "SELECT ", kind: "complete" },
      }),
      hasCode("PRECONDITION_FAILED", AGENT_UNAVAILABLE_MESSAGE),
    );

    await setPluginEnabled(workspace(), { enabled: false, pluginId: "copilot" });

    try {
      await assert.rejects(ask(), hasCode("PRECONDITION_FAILED"));
    } finally {
      await setPluginEnabled(workspace(), { enabled: true, pluginId: "copilot" });
    }

    assert.equal(models.asked.length, asked);
  });
});
