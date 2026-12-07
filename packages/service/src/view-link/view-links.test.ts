import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { createRouterClient } from "@orpc/server";
import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { valueText } from "@repo/contract/value/value-text";
import { publishViewLinkInput } from "@repo/contract/view-link/view-link-schema";
import type { PublishViewLinkInput } from "@repo/contract/view-link/view-link-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { viewLinks } from "@repo/db/drizzle-schema";

import { listActivity, undoActivity } from "../activity/activity.ts";
import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import { createApiKey } from "../api-key/api-keys.ts";
import { getObject } from "../object/objects.ts";
import { appRouter } from "../root-router.ts";
import { heldAs } from "../testing/approvals.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { fieldOf } from "../testing/records.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { fromTestClient } from "../testing/test-client.ts";
import { addMember, closeTestPools, setMemberRole } from "../testing/workspace.fixture.ts";
import { createView, deleteView, saveViewForEveryone, updateView } from "../view/views.ts";
import {
  listViewLinks,
  publishViewLink,
  readViewLink,
  revokeViewLink,
  unlockViewLink,
  viewLinkCookieName,
  viewLinkIdOf,
  viewLinkToken,
} from "./view-links.ts";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.deals (
  id int PRIMARY KEY,
  title text NOT NULL,
  amount numeric,
  secret_note text
);
INSERT INTO ${S}.deals
  SELECT n, 'Deal ' || lpad(n::text, 3, '0'), n * 10, 'private ' || n FROM generate_series(1, 150) AS n;
`;

const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);

describe("public view links on a connected Postgres", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let deals: ObjectDetail;
  let client = 0;

  const workspace = () => fixture.owner.workspace;

  const visit = async (token: string, proof: string | null = null) => {
    client += 1;

    return await readViewLink({ client: `198.51.100.${client % 250}`, proof, token });
  };

  const kindAt = async (token: string, proof: string | null = null) => {
    const shown = await visit(token, proof);

    return shown.kind;
  };

  const publish = async (overrides: Partial<PublishViewLinkInput> = {}) =>
    await publishViewLink(
      workspace(),
      publishViewLinkInput.parse({ name: "Big deals", object: "deals", view: "Big", ...overrides }),
    );

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    deals = await getObject(workspace(), "deals");
    const amount = fieldOf(deals, "amount").id;
    const secret = fieldOf(deals, "secret_note").id;

    await createView(workspace(), {
      config: {
        columns: [{ field: secret, hidden: true }],
        filter: {
          conditions: [{ field: amount, operator: "gte", value: "500" }],
          join: "and",
        },
        rowHeight: "short",
        sorts: [{ field: amount, direction: "desc" }],
      },
      name: "Big",
      object: "deals",
      type: "table",
    });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a token is the id signed: another token, or the id altered, opens nothing", async () => {
    const { link } = await publish();
    const token = tokenOf(link.url);
    assert.equal(viewLinkIdOf(token), link.id);
    assert.equal(viewLinkToken(link.id), token);
    assert.equal(viewLinkIdOf(`${token.slice(0, -2)}AA`), null);
    assert.equal(viewLinkIdOf("nonsense"), null);
    assert.deepEqual(await visit("nonsense"), { kind: "gone" });
  });

  test("the page reads everyone's view at request time: its fields, filter, sort and row cap", async () => {
    const amount = fieldOf(deals, "amount").id;
    const title = fieldOf(deals, "title").id;

    await updateView(workspace(), {
      config: { sorts: [{ field: title, direction: "asc" }] },
      object: "deals",
      view: "Big",
    });

    const { link } = await publish({ rowLimit: 100 });
    const shown = await visit(tokenOf(link.url));
    assert.equal(shown.kind, "open");
    assert.ok(shown.kind === "open");
    assert.deepEqual(
      shown.fields.map((field) => field.label).toSorted(),
      ["Amount", "Id", "Title"],
      "a field the view hides stays off the page",
    );
    assert.equal(shown.rows.length, 100);
    assert.equal(shown.truncated, true);
    assert.equal(shown.rows[0]?.[amount], 1500, "everyone's sort, not the publisher's own");
    assert.ok(shown.rows.every((row) => Number(row[amount]) >= 500));
    assert.ok(
      shown.rows.every((row) => !Object.keys(row).includes(fieldOf(deals, "secret_note").id)),
    );

    await fixture.customer.unsafe(`UPDATE ${fixture.S}.deals SET amount = 99999 WHERE id = 1`);
    const again = await visit(tokenOf(link.url));
    assert.ok(again.kind === "open");
    assert.equal(again.rows[0]?.[amount], 99_999, "read fresh: nothing kept in our database");

    const everything = await publish({ applyFilters: false, rowLimit: 1000 });
    const all = await visit(tokenOf(everything.link.url));
    assert.ok(all.kind === "open");
    assert.equal(all.rows.length, 150);
    assert.equal(all.truncated, false);
  });

  test("a password locks it until its proof is shown; a wrong one is refused", async () => {
    const { link } = await publish({ password: "correct horse" });
    const token = tokenOf(link.url);
    assert.deepEqual(await visit(token), { kind: "locked", name: "Big deals" });
    assert.equal(await unlockViewLink({ password: "wrong password", token }), null);

    const proof = await unlockViewLink({ password: "correct horse", token });
    assert.ok(proof !== null && proof !== "");
    assert.equal(await kindAt(token, proof), "open");
    assert.equal(await kindAt(token, `${proof}x`), "locked");

    const [stored] = await db.select().from(viewLinks).where(eq(viewLinks.id, link.id));
    assert.ok(
      stored !== undefined &&
        stored.passwordHash !== undefined &&
        stored.passwordHash !== null &&
        stored.passwordHash !== "" &&
        !stored.passwordHash.includes("correct horse"),
    );
  });

  test("unlocking sets the proof as an httpOnly cookie for the link's page alone, and answers only whether it did", async () => {
    const { link } = await publish({ password: "correct horse" });
    const token = tokenOf(link.url);

    const unlock = async (password: string) => {
      const resHeaders = new Headers();

      const answer = await createRouterClient(appRouter, {
        context: { headers: fromTestClient(), principal: { kind: "anonymous" }, resHeaders },
      }).viewLinks.unlock({ password, token });

      return { answer, cookie: resHeaders.get("set-cookie") };
    };

    assert.deepEqual(await unlock("wrong password"), { answer: { unlocked: false }, cookie: null });

    const { answer, cookie } = await unlock("correct horse");
    assert.deepEqual(answer, { unlocked: true });
    const [pair = "", ...fields] = (cookie ?? "").split("; ");
    const [name, proof = ""] = pair.split("=");
    assert.equal(name, viewLinkCookieName(token));
    assert.equal(await kindAt(token, proof), "open");
    assert.deepEqual(fields.toSorted(), [
      "HttpOnly",
      "Max-Age=86400",
      `Path=/share/${token}`,
      "SameSite=Lax",
    ]);
  });

  test("revoking closes it at once, and undo opens it again; publishing is final", async () => {
    const published = await publish();
    const token = tokenOf(published.link.url);
    const revoked = await revokeViewLink(workspace(), { viewLinkId: published.link.id });
    assert.equal(revoked.link.status, "revoked");
    assert.deepEqual(await visit(token), { kind: "gone" });

    await undoActivity(workspace(), { activityIds: revoked.activityIds });
    assert.equal(await kindAt(token), "open");

    await assert.rejects(
      undoActivity(workspace(), { activityIds: published.activityIds }),
      hasCode("BAD_REQUEST", /revoke it instead/u),
    );

    const listed = await listActivity(workspace(), {
      kinds: ["view_published", "view_unpublished"],
      limit: 10,
      object: "deals",
    });

    assert.ok(listed.entries.some((entry) => entry.kind === "view_unpublished"));
  });

  test("an expired link, or one whose publisher is no longer an admin, opens nothing", async () => {
    const { link } = await publish({ expiresInDays: 1 });
    await db
      .update(viewLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(viewLinks.id, link.id));
    assert.deepEqual(await visit(tokenOf(link.url)), { kind: "gone" });

    const adminId = await addMember(fixture.owner.workspaceId, "admin", "Ada");
    const admin = sessionClientFor(adminId);

    const byAdmin = await admin.viewLinks.publish({
      name: "Ada's link",
      object: "deals",
      view: "Big",
      workspace: fixture.owner.slug,
    });

    assert.equal(await kindAt(tokenOf(byAdmin.link.url)), "open");

    await setMemberRole(fixture.owner.workspaceId, adminId, "member");
    assert.deepEqual(await visit(tokenOf(byAdmin.link.url)), { kind: "gone" });

    const { links } = await listViewLinks(workspace(), { object: "deals" });
    const statuses = new Map(links.map((shown) => [shown.id, shown.status]));
    assert.equal(statuses.get(link.id), "expired");
    assert.equal(statuses.get(byAdmin.link.id), "dead");
  });

  test("undo reopens a revoked link only if it would open; an expired one stays as it is, a dead one can be closed for good", async () => {
    const statusOf = async (id: string) => {
      const { links } = await listViewLinks(workspace(), { object: "deals" });

      return links.find((shown) => shown.id === id)?.status;
    };

    const reopenedCount = async () => {
      const { entries } = await listActivity(workspace(), {
        kinds: ["view_published"],
        limit: 100,
        object: "deals",
      });

      return entries.length;
    };

    const expiring = await publish({ expiresInDays: 1, name: "Expiring" });
    const revoked = await revokeViewLink(workspace(), { viewLinkId: expiring.link.id });
    await db
      .update(viewLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(viewLinks.id, expiring.link.id));
    const reopenedBefore = await reopenedCount();

    await assert.rejects(
      undoActivity(workspace(), { activityIds: revoked.activityIds }),
      hasCode("CONFLICT", /expired/u),
    );

    assert.equal(await statusOf(expiring.link.id), "revoked");
    assert.equal(await reopenedCount(), reopenedBefore, "nothing logged");

    const expired = await publish({ expiresInDays: 1, name: "Expired" });
    await db
      .update(viewLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(viewLinks.id, expired.link.id));
    const unchanged = await revokeViewLink(workspace(), { viewLinkId: expired.link.id });
    assert.deepEqual(unchanged.activityIds, []);
    assert.equal(unchanged.link.status, "expired");

    const adminId = await addMember(fixture.owner.workspaceId, "admin", "Bo");
    const admin = sessionClientFor(adminId);
    const ref = { object: "deals", view: "Big", workspace: fixture.owner.slug };
    const reopenable = await admin.viewLinks.publish({ ...ref, name: "Bo's link" });
    const closable = await admin.viewLinks.publish({ ...ref, name: "Bo's other link" });
    const revokedByBo = await revokeViewLink(workspace(), { viewLinkId: reopenable.link.id });
    await setMemberRole(fixture.owner.workspaceId, adminId, "member");

    await assert.rejects(
      undoActivity(workspace(), { activityIds: revokedByBo.activityIds }),
      hasCode("CONFLICT", /no longer an admin/u),
    );

    const closed = await revokeViewLink(workspace(), { viewLinkId: closable.link.id });
    assert.equal(closed.link.status, "revoked");

    await setMemberRole(fixture.owner.workspaceId, adminId, "admin");
    await undoActivity(workspace(), { activityIds: revokedByBo.activityIds });
    assert.equal(await kindAt(tokenOf(reopenable.link.url)), "open");
    assert.deepEqual(await visit(tokenOf(closable.link.url)), { kind: "gone" });
    assert.equal(await statusOf(closable.link.id), "revoked");
  });

  test("a view with an open link can't be deleted; once revoked or expired it can, and undo restores the view", async () => {
    const { view } = await createView(workspace(), {
      config: emptyViewConfig(),
      name: "Shared",
      object: "deals",
      type: "table",
    });

    const ref = { object: "deals", view: view.id };
    const open = await publish({ name: "Shared deals", view: view.id });
    const expiring = await publish({ expiresInDays: 1, name: "Old deals", view: view.id });

    await assert.rejects(
      deleteView(workspace(), ref),
      hasCode("PRECONDITION_FAILED", /2 open public links.*revoke them first/u),
    );

    await db
      .update(viewLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(viewLinks.id, expiring.link.id));

    await assert.rejects(
      deleteView(workspace(), ref),
      hasCode("PRECONDITION_FAILED", /1 open public link \(“Shared deals”\): revoke it first/u),
    );

    assert.equal(await kindAt(tokenOf(open.link.url)), "open");

    const revoked = await revokeViewLink(workspace(), { viewLinkId: open.link.id });
    const deleted = await deleteView(workspace(), ref);
    await undoActivity(workspace(), { activityIds: deleted.activityIds });
    const restored = await getObject(workspace(), "deals");
    assert.ok(restored.views.some((shown) => shown.id === view.id));

    await assert.rejects(
      undoActivity(workspace(), { activityIds: revoked.activityIds }),
      hasCode("CONFLICT", /gone/u),
      "a closed link goes with its view",
    );
  });

  test("a member can't publish or list; an agent's publish waits for an admin", async () => {
    const memberId = await addMember(fixture.owner.workspaceId, "member", "Mo");
    const asMember = sessionClientFor(memberId);
    const input = { name: "Mine", object: "deals", view: "Big", workspace: fixture.owner.slug };
    await assert.rejects(asMember.viewLinks.publish(input), hasCode("FORBIDDEN"));
    await assert.rejects(
      asMember.viewLinks.list({ workspace: fixture.owner.slug }),
      hasCode("FORBIDDEN"),
    );

    const { token } = await createApiKey(workspace(), { name: "Agent key", scope: "admin" });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok);
    const listedBefore = await listViewLinks(workspace(), {});

    const held = await heldAs(
      routerClientFor({ key: found.key, kind: "api_key" }).viewLinks.publish(input),
    );

    assert.match(held.summary, /^Publish a view link/u);
    const listedAfter = await listViewLinks(workspace(), {});
    assert.equal(
      listedAfter.links.length,
      listedBefore.links.length,
      "nothing published meanwhile",
    );
  });

  test("a view saved for everyone changes what the link shows; the publisher's own change doesn't", async () => {
    const title = fieldOf(deals, "title").id;
    const { link } = await publish({ applyFilters: true });

    await saveViewForEveryone(workspace(), {
      config: { filter: { conditions: [{ sql: "id <= 2" }] } },
      object: "deals",
      view: "Big",
    });

    const shown = await visit(tokenOf(link.url));
    assert.ok(shown.kind === "open");
    assert.deepEqual(
      shown.rows.map((row) => valueText(row[title])).toSorted(),
      ["Deal 001", "Deal 002"],
      "a SQL condition saved for everyone runs on the link too",
    );
  });
});
