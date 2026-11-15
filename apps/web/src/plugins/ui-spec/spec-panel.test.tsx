import { buttonNamed, mount, settled, settledUntil, shownAlert } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { accessAt } from "@repo/contract";
import type { SpecContext, UiSpec } from "@repo/contract/plugin/ui-spec";
import { resolveInput, uiSpecSchema, validateUiSpec } from "@repo/contract/plugin/ui-spec";
import { UI_SPEC_FIXTURE } from "@repo/contract/plugin/ui-spec.fixture";
import type { AggregateResult } from "@repo/contract/record/aggregate-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { failureOf } from "@repo/contract/failure";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import type { HostComponents } from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { NO_VALUE } from "@/components/charts/measure-text";
import { orpc, procedureUtilsAt } from "@/orpc/client";

import { SpecPanel } from "./spec-panel";

const WORKSPACE = "workspace";
const COMPANY: SpecContext = { object: "companies", recordId: "7" };
const FIXTURE = uiSpecSchema.parse(UI_SPEC_FIXTURE);

const DEALS: ObjectWithSchema = {
  attributes: [
    makeAttribute({ id: "attr-name", label: "Name", objectId: "object-deals", slug: "name" }),
    makeAttribute({ id: "attr-amount", label: "Amount", objectId: "object-deals", slug: "amount" }),
  ],
  object: makeObject({
    id: "object-deals",
    labelPlural: "Deals",
    labelSingular: "Deal",
    slug: "deals",
  }),
  views: [],
};

const OPEN_DEALS: RecordPage = {
  nextCursor: null,
  referenceLabels: {},
  rows: [
    { id: "42", values: { "attr-amount": 12_000, "attr-name": "Acme renewal" } },
    { id: "43", values: { "attr-amount": 3000, "attr-name": "Globex pilot" } },
  ],
  total: { count: 3, kind: "exact" },
};

/** What the fixture's records.aggregate bindings answer, by key. */
const AGGREGATES = {
  allDealsValue: {
    groups: [{ keys: [], values: [15_000] }],
    referenceLabels: {},
    truncated: false,
  },
  dealsByStage: {
    groups: [
      { keys: ["lead"], values: [2] },
      { keys: ["won"], values: [1] },
    ],
    referenceLabels: {},
    truncated: false,
  },
} satisfies Record<string, AggregateResult>;

/** Links as anchors, so a test reads where they go. */
const COMPONENTS: HostComponents = {
  ...fakeHost().components,
  Link: ({ children, href }) => <a href={href}>{children}</a>,
  RecordLink: ({ children, object, recordId }) => (
    <a href={recordHref(WORKSPACE, object.slug, recordId)}>{children}</a>
  ),
};

interface Answers {
  /** The fixture's aggregates are read. */
  aggregates?: boolean;
  deals?: RecordPage;
}

/**
 * A query client holding what the fixture reads on a company's page, as far as `answers` go, and
 * reading none of it again. `clear()` leaves a finished mutation's collection timer running, which
 * holds the process open: mutations are never collected.
 */
const clientWith = ({ aggregates = false, deals }: Answers) => {
  const client = new QueryClient({
    defaultOptions: {
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
    },
  });
  const input = resolveInput(FIXTURE.data?.openDeals?.input ?? {}, COMPANY);
  if (deals && input) {
    client.setQueryData(
      procedureUtilsAt(["records", "list"]).queryKey({ input: { ...input, workspace: WORKSPACE } }),
      jsonValueSchema.parse(deals),
    );
  }
  for (const [key, answer] of aggregates ? Object.entries(AGGREGATES) : []) {
    const aggregate = resolveInput(FIXTURE.data?.[key]?.input ?? {}, COMPANY);
    client.setQueryData(
      procedureUtilsAt(["records", "aggregate"]).queryKey({
        input: { ...aggregate, workspace: WORKSPACE },
      }),
      jsonValueSchema.parse(answer),
    );
  }
  client.setQueryData(
    orpc.objects.get.queryKey({ input: { object: "deals", workspace: WORKSPACE } }),
    DEALS,
  );
  return client;
};

const countOf = (html: string, fragment: string) => html.split(fragment).length - 1;

/** React escapes the quotes a diagnostic's words carry. */
const asHtml = (text: string) => text.replaceAll('"', "&quot;");

/** What the oRPC route answers when a handler throws. */
const SERVER_FAULT = {
  code: "INTERNAL_SERVER_ERROR",
  data: {},
  defined: false,
  message: "boom",
  status: 500,
};

const Providers = ({ children, client }: { children: ReactNode; client: QueryClient }) => (
  <QueryClientProvider client={client}>
    <WorkspaceSlug value={WORKSPACE}>
      <PluginHostContext value={fakeHost({ components: COMPONENTS, slug: WORKSPACE })}>
        {children}
      </PluginHostContext>
    </WorkspaceSlug>
  </QueryClientProvider>
);

const render = (spec: UiSpec, context: SpecContext | null, answers: Answers) => {
  const client = clientWith(answers);
  try {
    return renderToString(
      <Providers client={client}>
        <SpecPanel spec={spec} context={context} />
      </Providers>,
    );
  } finally {
    client.clear();
  }
};

describe("a spec panel", () => {
  test("draws every node of the catalog with the app's components", () => {
    const html = render(FIXTURE, COMPANY, { aggregates: true, deals: OPEN_DEALS });
    const shown = {
      aggregateStat: [">All deals&#x27; value</span>", 'tabular-nums">15000</span>'],
      badge: ">42</span>",
      button: ">Mark as key account</button>",
      chart: '<figure aria-label="Count by stage"',
      grid: "sm:grid-cols-3",
      heading: '<h2 class="text-base font-semibold">Pipeline</h2>',
      link: [
        '<a href="/workspace/objects/deals">All deals</a>',
        'href="/workspace/objects/deals/42">This deal</a>',
        '<a href="https://example.com/playbook" target="_blank" rel="noopener noreferrer"',
      ],
      recordList: [
        '<li><a href="/workspace/objects/deals/42">Acme renewal</a></li>',
        '<li><a href="/workspace/objects/deals/43">Globex pilot</a></li>',
      ],
      recordTable: ['font-medium">Deal</th>', 'font-medium">Amount</th>', ">12000</td>"],
      stack: "flex-row flex-wrap items-center gap-2",
      stat: [
        ">Open deals</span>",
        'tabular-nums">3</span>',
        `>${formatNumberCellValue(250_000, { currency: "EUR", style: "currency" })}</span>`,
      ],
      text: '<p class="text-sm text-muted-foreground">Open deals with this company.</p>',
    };
    for (const [type, fragments] of Object.entries(shown)) {
      for (const fragment of [fragments].flat()) {
        assert.ok(html.includes(fragment), `${type}: ${fragment}`);
      }
    }
    assert.ok(html.includes('aria-disabled="false"'), "any member may press it at once");
  });

  test("shows a placeholder where a binding is still reading", () => {
    const html = render(FIXTURE, COMPANY, {});
    assert.ok(html.includes('data-slot="skeleton"'));
    assert.ok(!html.includes("Acme renewal"));
    assert.ok(html.includes(">Pipeline</h2>"), "literal text shows at once");
  });

  test("off a record page, every node that needs the record says so, and its button waits", () => {
    const html = render(FIXTURE, null, { deals: OPEN_DEALS });
    assert.equal(
      countOf(html, "It shows on a record&#x27;s page"),
      5,
      "the stat, badge, list, table and chart",
    );
    assert.ok(html.includes('title="It works on a record&#x27;s page"'));
    assert.ok(!html.includes(`>${NO_VALUE}<`));
    assert.ok(!html.includes("Acme renewal"));
  });

  test("a refused binding says why in every node bound to it; only an empty value shows —", () => {
    const refused = uiSpecSchema.parse({
      data: { deals: { input: { object: "deals" }, procedure: "records.update" } },
      root: {
        children: [
          { data: "deals", type: "recordList" },
          { label: "Deals", type: "stat", value: { $data: "deals" } },
          { text: { $data: "deals" }, type: "text" },
        ],
        type: "stack",
      },
    });
    assert.equal(
      countOf(render(refused, COMPANY, {}), "records.update writes: a binding only reads"),
      3,
    );

    const pointed = uiSpecSchema.parse({
      data: { openDeals: FIXTURE.data?.openDeals },
      root: {
        children: [
          { label: "Lost", type: "stat", value: { $data: "openDeals", path: "nope" } },
          { text: { $data: "openDeals", path: "rows" }, type: "text" },
        ],
        type: "stack",
      },
    });
    const html = render(pointed, COMPANY, { deals: OPEN_DEALS });
    assert.ok(html.includes(`tabular-nums">${NO_VALUE}</span>`));
    assert.ok(html.includes("openDeals.rows is a list: point path at one value"));
  });

  test("a stored records binding that names no object says what the agent was told", () => {
    const spec = uiSpecSchema.parse({
      data: { deals: { input: {}, procedure: "records.list" } },
      root: { data: "deals", type: "recordList" },
    });
    const messages = validateUiSpec(spec, accessAt, "record.tabs").map(({ message }) => message);
    assert.equal(messages.length, 1);
    const html = render(spec, COMPANY, {});
    assert.ok(html.includes(asHtml(messages[0] ?? "")), html);
    assert.ok(!html.includes('data-slot="skeleton"'));
  });

  test("a failed read says so wherever it shows, and Try again reads it again", async (t) => {
    const lists: string[] = [];
    t.mock.method(globalThis, "fetch", (url: string) => {
      lists.push(url);
      return Promise.resolve(
        lists.length === 1
          ? Response.json({ json: SERVER_FAULT }, { status: 500 })
          : Response.json({ json: OPEN_DEALS }),
      );
    });
    const client = clientWith({ aggregates: true });
    const page = await mount(
      <Providers client={client}>
        <SpecPanel spec={FIXTURE} context={COMPANY} />
      </Providers>,
    );
    t.after(async () => {
      await page.unmount();
      client.clear();
    });
    const retries = () =>
      [...page.container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Try again",
      );

    await settledUntil(() => retries().length > 0);
    assert.equal(retries().length, 4, "the stat, badge, list and table");
    assert.ok(page.container.textContent?.includes(failureOf(SERVER_FAULT).message));

    await settled(() => retries()[0]?.click());
    await settledUntil(() => page.container.textContent?.includes("Acme renewal") === true);
    assert.equal(retries().length, 0);
    assert.ok(lists.every((url) => url.endsWith("/api/orpc/records/list")));
  });
});

describe("a spec panel's button", () => {
  test("asks first when its write may overwrite data, then makes it in the panel's workspace", async (t) => {
    const sent: { body: string; url: string }[] = [];
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      sent.push({ body: String(init.body), url });
      return Promise.resolve(Response.json({ json: { record: { id: "7", values: {} } } }));
    });
    const client = clientWith({ aggregates: true, deals: OPEN_DEALS });
    const page = await mount(
      <Providers client={client}>
        <SpecPanel spec={FIXTURE} context={COMPANY} />
        <GlobalAlertDialog />
      </Providers>,
    );
    t.after(async () => {
      await page.unmount();
      client.clear();
    });

    const button = buttonNamed("Mark as key account", page.container);
    await settled(() => button?.click());
    const asking = shownAlert();
    assert.ok(asking);
    assert.equal(asking.querySelector("h2")?.textContent, "Mark as key account?");
    const confirm = buttonNamed("Mark as key account", asking);
    assert.match(confirm?.className ?? "", /\bbg-destructive/u);
    assert.equal(sent.length, 0);

    await settled(() => confirm?.click());
    await settledUntil(() => sent.length > 0);
    await settledUntil(() => shownAlert() === null);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/records\/update$/u);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? "null").json, {
      object: "companies",
      recordId: "7",
      values: { tier: "key" },
      workspace: WORKSPACE,
    });
    const [write] = client.getMutationCache().getAll();
    assert.deepEqual(write?.options.mutationKey, orpc.records.update.mutationKey());
  });
});
