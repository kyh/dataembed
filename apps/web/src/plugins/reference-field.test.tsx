import { buttonNamed, click, mount, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { ReadFallback } from "@/components/app/read-fallback";
import { orpc } from "@/orpc/client";

import { appRegistry } from "./registry";

const COMPANIES = makeObject({ id: "5b0e8d0c-6f0e-4c58-9f52-3d3c3a1f7a01" });
const PEOPLE = makeObject({
  id: "5b0e8d0c-6f0e-4c58-9f52-3d3c3a1f7a02",
  labelPlural: "People",
  labelSingular: "Person",
  slug: "people",
});
const COMPANY = makeAttribute({
  config: {
    reference: { columns: ["company_id"], targetColumns: ["id"], targetObjectId: COMPANIES.id },
  },
  label: "Company",
  objectId: PEOPLE.id,
  slug: "company_id",
  type: "record_reference",
});

const FAILED = /This couldn't load\. Trying again usually fixes it\./u;

/** Answers every call the app's client makes with `json`, as the server would with `status`. */
const serverAnswering = (t: TestContext, json: JsonValue, status = 200) => {
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ json }, { status })));
};

const serverFailing = (t: TestContext) =>
  serverAnswering(t, { code: "INTERNAL_SERVER_ERROR", defined: false, message: "It broke" }, 500);

/** The reference field type's UI as the app binds it, reading through the app's client. */
const mountField = async (t: TestContext, ui: ReactNode) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = fakeHost();
  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <PluginHostContext
        value={{ ...host, components: { ...host.components, ReadFallback }, orpc }}
      >
        {ui}
      </PluginHostContext>
    </QueryClientProvider>,
  );
  t.after(async () => {
    await page.unmount();
    queryClient.clear();
  });
  return page.container;
};

/** What the page says, its popups (which portal into the body) included. */
const shownIn = (container: Element) =>
  `${container.textContent ?? ""}${document.body.textContent ?? ""}`;

/** What an editor did: each commit's arguments, and each label it remembered. */
interface Heard {
  committed: JsonValue[][];
  remembered: string[][];
}

/** The record a search found, in the picker's list (which portals into the body). */
const foundRecord = (label: string) =>
  [...document.body.querySelectorAll("[cmdk-item]")].find((item) => item.textContent === label);

/** The editor of a person's company, Acme (record 7) linked, with its picker open. */
const openPicker = async (t: TestContext) => {
  const Editor = appRegistry.fieldType("record_reference")?.binding.Editor;
  assert.ok(Editor);
  const heard: Heard = { committed: [], remembered: [] };
  const container = await mountField(
    t,
    <Editor
      attribute={COMPANY}
      context={{
        labelOf: () => "Acme",
        object: PEOPLE,
        objects: new Map([[COMPANIES.id, COMPANIES]]),
        remember: (...label) => heard.remembered.push(label),
      }}
      onCommit={(...committed) => {
        heard.committed.push(committed);
        return Promise.resolve({ kind: "saved" });
      }}
      recordId="1"
      value="7"
    />,
  );
  await click(buttonNamed("Change", container));
  return { container, heard };
};

describe("a reference's record picker, with a record linked", () => {
  test("says when a search finds nothing", async (t) => {
    serverAnswering(t, { results: [] });
    const { container } = await openPicker(t);
    await settledUntil(() => shownIn(container).includes("No companies found."));
    assert.match(shownIn(container), /Clear/u, "beside the way to unlink it");
  });

  test("says when a search fails, with a way to try again", async (t) => {
    serverFailing(t);
    const { container } = await openPicker(t);
    await settledUntil(() => FAILED.test(shownIn(container)));
    assert.ok(buttonNamed("Try again"));
  });

  test("names the record it links, so its chip can show before the record is read again", async (t) => {
    serverAnswering(t, { results: [{ id: "9", label: "Globex", object: COMPANIES.slug }] });
    const { heard } = await openPicker(t);
    await settledUntil(() => foundRecord("Globex") !== undefined);
    await click(foundRecord("Globex"));
    assert.deepEqual(heard.remembered, [[COMPANIES.id, "9", "Globex"]]);
    assert.deepEqual(heard.committed, [["9"]], "the value alone is what's saved");
  });
});

describe("a reference's settings", () => {
  test("say why when the objects to link to can't be read", async (t) => {
    serverFailing(t);
    const ConfigForm = appRegistry.fieldType("record_reference")?.binding.ConfigForm;
    assert.ok(ConfigForm);
    const container = await mountField(
      t,
      <ConfigForm
        attribute={null}
        attributes={[]}
        disabled={false}
        object={PEOPLE}
        onChange={() => null}
        value={{}}
      />,
    );
    await settledUntil(() => FAILED.test(shownIn(container)));
    assert.ok(buttonNamed("Try again", container));
  });
});
