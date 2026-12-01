import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";

import { callAgentTool } from "../agent-tools/call.ts";
import { findAgentTool } from "../agent-tools/registry.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { addMember, closeTestPools, testKeyPrincipal } from "../testing/workspace.fixture.ts";

const FIXTURE = (S: string) => `
  CREATE TABLE ${S}.deals (id int PRIMARY KEY, name text);
  INSERT INTO ${S}.deals SELECT g, 'Deal ' || g FROM generate_series(1, 5) g;
`;

const as = (userId: string) => sessionClientFor(userId).savedQueries;

describe("saved queries", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let memberId: string;
  let otherId: string;

  const owner = () => as(fixture.owner.userId);
  const workspace = () => fixture.owner.slug;

  const draft = (name: string, sql = `SELECT name FROM ${fixture.S}.deals ORDER BY id`) => ({
    dataSource: fixture.dataSourceId,
    name,
    sql,
    workspace: workspace(),
  });

  const names = async (userId: string) => {
    const { queries } = await as(userId).list({ workspace: workspace() });

    return queries.map((query) => `${query.name} (${query.source})`);
  };

  const keyOf = (userId: string, scope: Scope) =>
    routerClientFor(
      testKeyPrincipal({ workspaceId: fixture.owner.workspaceId, userId }, scope, "member"),
    ).savedQueries;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    memberId = await addMember(fixture.owner.workspaceId, "member", "Member");
    otherId = await addMember(fixture.owner.workspaceId, "member", "Other");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a query saved for oneself is that person's alone, and changes in place", async () => {
    const { activityIds, query } = await as(memberId).save(draft("Open deals"));
    assert.equal(activityIds.length, 1);

    assert.deepEqual(
      { ...query, id: undefined },
      {
        dataSource: fixture.dataSourceId,
        id: undefined,
        name: "Open deals",
        overridesEveryone: false,
        source: "me",
        sql: `SELECT name FROM ${fixture.S}.deals ORDER BY id`,
      },
    );

    assert.deepEqual(await names(memberId), ["Open deals (me)"]);
    assert.deepEqual(await names(otherId), []);

    const renamed = await as(memberId).save({ ...draft("Every deal"), id: query.id });
    assert.equal(renamed.query.id, query.id);
    assert.deepEqual(await names(memberId), ["Every deal (me)"]);

    await assert.rejects(
      as(otherId).save({ ...draft("Theirs"), id: query.id }),
      hasCode("NOT_FOUND"),
    );

    await as(memberId).delete({ query: query.id, workspace: workspace() });
    assert.deepEqual(await names(memberId), []);
  });

  test("everyone's: an admin saves it, a member keeps a version of their own over it", async () => {
    const shared = await owner().saveForEveryone(draft("Pipeline"));
    assert.equal(shared.query.source, "everyone");
    assert.deepEqual(await names(memberId), ["Pipeline (everyone)"]);
    assert.deepEqual(await names(otherId), ["Pipeline (everyone)"]);

    const { id } = shared.query;
    const own = await as(memberId).save({ ...draft("My pipeline"), id });
    assert.equal(own.query.overridesEveryone, true);
    assert.deepEqual(await names(memberId), ["My pipeline (me)"]);
    assert.deepEqual(await names(otherId), ["Pipeline (everyone)"]);

    await as(memberId).delete({ query: id, workspace: workspace() });
    assert.deepEqual(await names(memberId), ["Pipeline (everyone)"]);

    await assert.rejects(
      as(memberId).delete({ query: id, workspace: workspace() }),
      hasCode("BAD_REQUEST", /only an admin/u),
    );

    await assert.rejects(
      as(memberId).deleteForEveryone({ query: id, workspace: workspace() }),
      hasCode("FORBIDDEN"),
    );

    await assert.rejects(as(memberId).saveForEveryone(draft("Mine")), hasCode("FORBIDDEN"));

    const deleted = await owner().deleteForEveryone({ query: id, workspace: workspace() });
    assert.deepEqual(await names(otherId), []);

    await sessionClientFor(fixture.owner.userId).activity.undo({
      activityIds: deleted.activityIds,
      workspace: workspace(),
    });

    assert.deepEqual(await names(otherId), ["Pipeline (everyone)"]);
    await owner().deleteForEveryone({ query: id, workspace: workspace() });
  });

  test("saving one's own for everyone moves it there", async () => {
    const mine = await owner().save(draft("Biggest deals"));
    const shared = await owner().saveForEveryone({ ...draft("Biggest deals"), id: mine.query.id });
    assert.equal(shared.query.source, "everyone");
    assert.equal(shared.query.overridesEveryone, false);
    assert.deepEqual(await names(fixture.owner.userId), ["Biggest deals (everyone)"]);
    assert.deepEqual(await names(otherId), ["Biggest deals (everyone)"]);
    await owner().deleteForEveryone({ query: mine.query.id, workspace: workspace() });
  });

  test("a saved query runs on its data source, for a read key too, which can't save", async () => {
    const { query } = await as(memberId).save(draft("Names"));
    const reader = keyOf(memberId, "read");
    const { queries } = await reader.list({ workspace: workspace() });
    assert.deepEqual(
      queries.map((listed) => listed.id),
      [query.id],
    );

    const result = await reader.run({ limit: 2, query: "Names", workspace: workspace() });
    assert.deepEqual(result.rows, [["Deal 1"], ["Deal 2"]]);
    assert.equal(result.truncated, true);

    await assert.rejects(reader.save(draft("Not allowed")), hasCode("FORBIDDEN"));

    await assert.rejects(
      as(otherId).run({ limit: 10, query: query.id, workspace: workspace() }),
      hasCode("NOT_FOUND"),
    );

    const tool = findAgentTool("saved_queries_run");
    assert.ok(tool);

    const outcome = await callAgentTool(
      testKeyPrincipal(
        { workspaceId: fixture.owner.workspaceId, userId: memberId },
        "read",
        "member",
      ),
      tool,
      { query: query.id },
      "https://crm.example.com",
    );

    assert.ok(outcome.kind === "ran", outcome.text);
    assert.match(outcome.text, /Deal 5/u);
    await as(memberId).delete({ query: query.id, workspace: workspace() });
  });

  test("a query is named by its id, or by a name only it has", async () => {
    const first = await as(memberId).save(draft("Twin"));
    const second = await as(memberId).save(draft("Twin", "select 2"));

    await assert.rejects(
      as(memberId).run({ limit: 1, query: "Twin", workspace: workspace() }),
      hasCode("BAD_REQUEST", /2 saved queries are named “Twin”/u),
    );

    const byId = await as(memberId).run({
      limit: 1,
      query: second.query.id,
      workspace: workspace(),
    });

    assert.deepEqual(byId.rows, [["2"]]);
    await as(memberId).delete({ query: second.query.id, workspace: workspace() });
    await as(memberId).delete({ query: "Twin", workspace: workspace() });
    assert.deepEqual(await names(memberId), [], `${first.query.id} went by its name`);
  });

  test("what isn't there is refused: an unknown query, an unknown data source", async () => {
    await assert.rejects(
      as(memberId).save({ ...draft("Nowhere"), id: randomUUID() }),
      hasCode("NOT_FOUND"),
    );

    await assert.rejects(
      as(memberId).save({ ...draft("Elsewhere"), dataSource: randomUUID() }),
      hasCode("NOT_FOUND"),
    );

    await assert.rejects(
      as(memberId).delete({ query: randomUUID(), workspace: workspace() }),
      hasCode("NOT_FOUND"),
    );

    await assert.rejects(
      owner().deleteForEveryone({ query: randomUUID(), workspace: workspace() }),
      hasCode("NOT_FOUND"),
    );
  });
});
