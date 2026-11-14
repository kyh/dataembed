import { buttonNamed, click, mount, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { isText } from "@repo/contract/crm/value-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { orpc } from "@/orpc/client";

import { appRegistry } from "./registry";

const COMPANIES = makeObject();
const NAME = makeAttribute({ label: "Name", slug: "name" });
const RECORD_ID = "7";

const entry = (id: string, body: JsonObject): JsonObject => ({
  actor: { id: "user-1", name: "Ada", type: "user" },
  agentSessionId: null,
  createdAt: "2026-03-01T10:00:00.000Z",
  id,
  objectId: COMPANIES.id,
  objectLabel: COMPANIES.labelPlural,
  recordId: RECORD_ID,
  revertsId: null,
  undo: { code: "final", reason: "A note stays", state: "refused" },
  viewName: null,
  ...body,
});

const note = (id: string, message: string) => entry(id, { kind: "comment", message });

/** The name changed, with `provenance` for it. */
const update = (id: string, provenance: JsonObject) =>
  entry(id, {
    changes: [{ after: "Acme Inc", attributeId: NAME.id, before: "Acme", provenance }],
    kind: "record_updated",
  });

// oxlint-disable-next-line no-script-url -- the address a source must never link to
const SCRIPT_URL = "javascript:alert(1)";

/** Answers each read of the timeline with `pageAfter(cursor)`, and keeps what each asked. */
const timelineServer = (t: TestContext, pageAfter: (cursor: string | null) => JsonObject) => {
  const asked: JsonObject[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    const input: JsonObject = JSON.parse(String(init.body)).json;
    asked.push(input);
    const { cursor = null } = input;
    return Promise.resolve(
      Response.json({ json: pageAfter(cursor !== null && isText(cursor) ? cursor : null) }),
    );
  });
  return asked;
};

/** The record page's Activity section as the app binds it, reading through the app's client. */
const mountTimeline = async (t: TestContext) => {
  const Panel = appRegistry.panel("core-record/activity")?.Component;
  assert.ok(Panel);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={fakeHost({ orpc })}>
        <Panel
          context={{
            attributes: [NAME],
            object: COMPANIES,
            record: { id: RECORD_ID, values: {} },
            recordId: RECORD_ID,
            referenceLabels: {},
            save: () => Promise.resolve({ kind: "saved" }),
          }}
          options={{}}
        />
      </PluginHostContext>
    </QueryClientProvider>,
  );
  t.after(async () => {
    await page.unmount();
    queryClient.clear();
  });
  return page.container;
};

describe("a record's timeline", () => {
  test("reads older history a page at a time, for as long as there is more", async (t) => {
    const older = "0b0e8d0c-6f0e-4c58-9f52-3d3c3a1f7a09";
    const asked = timelineServer(t, (cursor) =>
      cursor === older
        ? { entries: [note("n1", "Met at the fair")], nextCursor: null }
        : { entries: [note("n2", "Called them today")], nextCursor: older },
    );
    const container = await mountTimeline(t);
    await settledUntil(() => (container.textContent ?? "").includes("Called them today"));
    assert.doesNotMatch(container.textContent ?? "", /Met at the fair/u);

    await click(buttonNamed("Load more", container));
    await settledUntil(() => (container.textContent ?? "").includes("Met at the fair"));
    assert.match(container.textContent ?? "", /Called them today/u, "the newer entries stay");
    assert.equal(asked.at(-1)?.cursor, older);
    assert.equal(buttonNamed("Load more", container), undefined, "nothing older is left");
  });

  test("shows where a written value came from: its model, reasoning and sources", async (t) => {
    timelineServer(t, () => ({
      entries: [
        update("u1", {
          model: "anthropic/claude-opus-5.5",
          reasoning: "Its About page says so.",
          sources: [
            { title: "About Acme", url: "https://acme.com/about" },
            { title: "A script", url: SCRIPT_URL },
          ],
        }),
      ],
      nextCursor: null,
    }));
    const container = await mountTimeline(t);
    await settledUntil(() => (container.textContent ?? "").includes("anthropic/claude-opus-5.5"));
    assert.match(container.textContent ?? "", /Its About page says so\./u);
    const links = [...container.querySelectorAll("a")];
    assert.deepEqual(
      links.map((link) => [link.textContent, link.href, link.target, link.rel]),
      [["About Acme", "https://acme.com/about", "_blank", "noreferrer"]],
      "only a web address is a link",
    );
    assert.match(container.textContent ?? "", /A script/u);
    assert.equal(buttonNamed("Show more", container), undefined, "short enough to show whole");
  });

  test("keeps long reasoning to a couple of lines until asked for more", async (t) => {
    timelineServer(t, () => ({
      entries: [update("u1", { reasoning: "The page lists it. ".repeat(40) })],
      nextCursor: null,
    }));
    const container = await mountTimeline(t);
    await settledUntil(() => buttonNamed("Show more", container) !== undefined);
    assert.equal(buttonNamed("Show more", container)?.getAttribute("aria-expanded"), "false");

    await click(buttonNamed("Show more", container));
    assert.equal(buttonNamed("Show less", container)?.getAttribute("aria-expanded"), "true");
  });
});
