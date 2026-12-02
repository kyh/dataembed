import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { RecordSearchResult } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { buttonNamed, click, mount, settledUntil } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { orpc } from "#/orpc/client.ts";
import { rpc, rpcRefusal, server } from "#/test/msw.ts";

import { appRegistry } from "./registry.ts";

const COMPANIES = makeObject({ id: "5b0e8d0c-6f0e-4c58-9f52-3d3c3a1f7a01" });

const PEOPLE = makeObject({
  id: "5b0e8d0c-6f0e-4c58-9f52-3d3c3a1f7a02",
  labelPlural: "People",
  labelSingular: "Person",
  slug: "people",
});

const COMPANY = makeField({
  config: {
    reference: { columns: ["company_id"], targetColumns: ["id"], targetObjectId: COMPANIES.id },
  },
  label: "Company",
  objectId: PEOPLE.id,
  slug: "company_id",
  type: "record_reference",
});

const FAILED = /This couldn't load\. Trying again usually fixes it\./u;

const brokeDown = () =>
  rpcRefusal(500, { code: "INTERNAL_SERVER_ERROR", defined: false, message: "It broke" });

const searchFinding = (results: RecordSearchResult[]) => {
  server.use(rpc("records", "search", () => HttpResponse.json({ json: { results } })));
};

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

  t.onTestFinished(async () => {
    await page.unmount();
    queryClient.clear();
  });

  return page.container;
};

const shownIn = (container: Element) =>
  `${container.textContent ?? ""}${document.body.textContent ?? ""}`;

interface Heard {
  committed: JsonValue[][];
  remembered: string[][];
}

const foundRecord = (label: string) =>
  [...document.body.querySelectorAll("[cmdk-item]")].find((item) => item.textContent === label);

const openPicker = async (t: TestContext) => {
  const Editor = appRegistry.fieldType("record_reference")?.binding.Editor;
  assert.ok(Editor);
  const heard: Heard = { committed: [], remembered: [] };

  const container = await mountField(
    t,
    <Editor
      field={COMPANY}
      context={{
        labelOf: () => "Acme",
        object: PEOPLE,
        objects: new Map([[COMPANIES.id, COMPANIES]]),
        remember: (...label) => {
          heard.remembered.push(label);
        },
      }}
      onCommit={async (...committed) => {
        heard.committed.push(committed);

        return await Promise.resolve({ kind: "saved" });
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
    searchFinding([]);
    const { container } = await openPicker(t);
    await settledUntil(() => shownIn(container).includes("No companies found."));
    assert.match(shownIn(container), /Clear/u, "beside the way to unlink it");
  });

  test("says when a search fails, with a way to try again", async (t) => {
    server.use(rpc("records", "search", brokeDown));
    const { container } = await openPicker(t);
    await settledUntil(() => FAILED.test(shownIn(container)));
    assert.ok(buttonNamed("Try again"));
  });

  test("names the record it links, so its chip can show before the record is read again", async (t) => {
    searchFinding([{ id: "9", label: "Globex", object: COMPANIES.slug }]);
    const { heard } = await openPicker(t);
    await settledUntil(() => foundRecord("Globex") !== undefined);
    await click(foundRecord("Globex"));
    assert.deepEqual(heard.remembered, [[COMPANIES.id, "9", "Globex"]]);
    assert.deepEqual(heard.committed, [["9"]], "the value alone is what's saved");
  });
});

describe("a reference's settings", () => {
  test("say why when the objects to link to can't be read", async (t) => {
    server.use(rpc("objects", "list", brokeDown));
    const ConfigForm = appRegistry.fieldType("record_reference")?.binding.ConfigForm;
    assert.ok(ConfigForm);

    const container = await mountField(
      t,
      <ConfigForm
        field={null}
        fields={[]}
        disabled={false}
        object={PEOPLE}
        onChange={() => {}}
        value={{}}
      />,
    );

    await settledUntil(() => FAILED.test(shownIn(container)));
    assert.ok(buttonNamed("Try again", container));
  });
});
