import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { accessAt } from "@repo/contract";
import { failureOf } from "@repo/contract/failure";
import type { ObjectDetail } from "@repo/contract/object/object-schema";
import type { SpecContext, UiSpec } from "@repo/contract/plugin/ui-spec";
import { resolveInput, uiSpecSchema, validateUiSpec } from "@repo/contract/plugin/ui-spec";
import { UI_SPEC_FIXTURE } from "@repo/contract/plugin/ui-spec.fixture";
import type { AggregateResult } from "@repo/contract/record/aggregate-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import type { HostComponents } from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { buttonNamed, mount, settled, settledUntil, shownAlert } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, test } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { NO_VALUE } from "#/components/charts/measure-text.ts";
import { orpc, procedureUtilsAt } from "#/orpc/client.ts";
import { server } from "#/test/msw.ts";

import { SpecPanel } from "./spec-panel.tsx";

const rpcBodySchema = z.object({ json: jsonValueSchema });

const WORKSPACE = "workspace";
const COMPANY: SpecContext = { object: "companies", recordId: "7" };
const FIXTURE = uiSpecSchema.parse(UI_SPEC_FIXTURE);

const DEALS: ObjectDetail = {
  fields: [
    makeField({ id: "field-name", label: "Name", objectId: "object-deals", slug: "name" }),
    makeField({ id: "field-amount", label: "Amount", objectId: "object-deals", slug: "amount" }),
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
  records: [
    { id: "42", values: { "field-amount": 12_000, "field-name": "Acme renewal" } },
    { id: "43", values: { "field-amount": 3000, "field-name": "Globex pilot" } },
  ],
  total: { count: 3, kind: "exact" },
};

const THIS_DEAL = {
  record: { id: "7", values: { "field-amount": 9000, "field-name": "Initech expansion" } },
  referenceLabels: {},
};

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

const COMPONENTS: HostComponents = {
  ...fakeHost().components,
  Link: ({ children, href }) => <a href={href}>{children}</a>,
  RecordLink: ({ children, object, recordId }) => (
    <a href={recordHref(WORKSPACE, object.slug, recordId)}>{children}</a>
  ),
};

interface Answers {
  aggregates?: boolean;
  deals?: RecordPage;
}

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

  const thisDeal = resolveInput(FIXTURE.data?.thisDeal?.input ?? {}, COMPANY);

  if (thisDeal) {
    client.setQueryData(
      procedureUtilsAt(["records", "get"]).queryKey({
        input: { ...thisDeal, workspace: WORKSPACE },
      }),
      jsonValueSchema.parse(THIS_DEAL),
    );
  }

  client.setQueryData(
    orpc.objects.get.queryKey({ input: { object: "deals", workspace: WORKSPACE } }),
    DEALS,
  );

  return client;
};

const countOf = (html: string, fragment: string) => html.split(fragment).length - 1;

const asHtml = (text: string) => text.replaceAll('"', "&quot;");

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
      ask: ['placeholder="Ask about this company"', ">What&#x27;s stalling?</button>"],
      badge: ">42</span>",
      button: ">Mark as key account</button>",
      callout: ['role="note"', '<p class="font-medium">Heads up</p>', ">Renewal is due.</p>"],
      card: ['<h3 class="text-sm font-medium">Account</h3>', ">3</p>"],
      chart: '<figure aria-label="Count by stage"',
      grid: "sm:grid-cols-3",
      heading: '<h2 class="font-heading text-base font-semibold">Pipeline</h2>',
      link: [
        '<a href="/workspace/objects/deals">All deals</a>',
        'href="/workspace/objects/deals/42">This deal</a>',
        '<a href="https://example.com/playbook" target="_blank" rel="noopener noreferrer"',
      ],
      recordList: [
        '<li><a href="/workspace/objects/deals/42">Acme renewal</a></li>',
        '<li><a href="/workspace/objects/deals/43">Globex pilot</a></li>',
      ],
      progress: [
        ">Open deals toward 10</",
        `>${formatNumberCellValue(0.3, { style: "percent" })}</span>`,
      ],
      recordFields: ['truncate text-muted-foreground">Amount</dt>', ">9000</dd>"],
      recordTable: ['font-medium">Deal</th>', 'font-medium">Amount</th>', ">12000</td>"],
      separator: 'data-slot="separator"',
      stack: "flex-row flex-wrap items-center gap-2",
      tabs: [">Progress</button>", ">Notes</button>"],
      tag: ['data-slot="select-option-badge"', ">Customer</span>"],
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
      8,
      "the stat, badge, list, table, chart, card, record fields and progress",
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
          { text: { $data: "openDeals", path: "records" }, type: "text" },
        ],
        type: "stack",
      },
    });

    const html = render(pointed, COMPANY, { deals: OPEN_DEALS });
    assert.ok(html.includes(`tabular-nums">${NO_VALUE}</span>`));
    assert.ok(html.includes("openDeals.records is a list: point path at one value"));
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
    server.use(
      http.post("*/api/orpc/*", ({ request }) => {
        lists.push(request.url);

        return lists.length === 1
          ? HttpResponse.json({ json: SERVER_FAULT }, { status: 500 })
          : HttpResponse.json({ json: OPEN_DEALS });
      }),
    );
    const client = clientWith({ aggregates: true });

    const page = await mount(
      <Providers client={client}>
        <SpecPanel spec={FIXTURE} context={COMPANY} />
      </Providers>,
    );

    t.onTestFinished(async () => {
      await page.unmount();
      client.clear();
    });

    const retries = () =>
      [...page.container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Try again",
      );

    await settledUntil(() => retries().length > 0);
    assert.equal(retries().length, 6, "the stat, badge, list, table, card and progress");
    assert.ok(page.container.textContent?.includes(failureOf(SERVER_FAULT).message));

    await settled(() => retries()[0]?.click());
    await settledUntil(() => page.container.textContent?.includes("Acme renewal"));
    assert.equal(retries().length, 0);
    assert.ok(lists.every((url) => url.endsWith("/api/orpc/records/list")));
  });
});

describe("a spec panel's button", () => {
  test("asks first when its write may overwrite data, then makes it in the panel's workspace", async (t) => {
    const sent: { body: JsonValue; url: string }[] = [];
    server.use(
      http.post("*/api/orpc/*", async ({ request }) => {
        sent.push({ body: rpcBodySchema.parse(await request.json()).json, url: request.url });

        return HttpResponse.json({ json: { activityIds: [], records: [{ id: "7", values: {} }] } });
      }),
    );
    const client = clientWith({ aggregates: true, deals: OPEN_DEALS });

    const page = await mount(
      <Providers client={client}>
        <SpecPanel spec={FIXTURE} context={COMPANY} />
        <GlobalAlertDialog />
      </Providers>,
    );

    t.onTestFinished(async () => {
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
    assert.deepEqual(sent[0]?.body, {
      object: "companies",
      records: [{ recordId: "7", values: { tier: "key" } }],
      workspace: WORKSPACE,
    });
    const [write] = client.getMutationCache().getAll();
    assert.deepEqual(write?.options.mutationKey, orpc.records.update.mutationKey());
  });
});
