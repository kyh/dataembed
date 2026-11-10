import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { SpecContext, UiSpec } from "@repo/contract/plugin/ui-spec";
import { resolveInput, uiSpecSchema } from "@repo/contract/plugin/ui-spec";
import { UI_SPEC_FIXTURE } from "@repo/contract/plugin/ui-spec.fixture";
import type { AggregateResult } from "@repo/contract/record/aggregate-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import type { MemberRole, WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import type { HostComponents } from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { alertDialog } from "@repo/ui/components/alert-dialog";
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
  total: { count: 3, exact: true },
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

const summaryOf = (role: MemberRole): WorkspaceSummary => ({
  dataSourceCount: 1,
  objectCount: 2,
  workspace: { id: "workspace-1", name: "Acme", role, slug: WORKSPACE },
});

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
  role?: MemberRole;
}

/**
 * A query client holding what the fixture reads on a company's page, as far as `answers` go, and
 * reading none of it again. `clear()` leaves a finished mutation's collection timer running, which
 * holds the process open: mutations are never collected.
 */
const clientWith = ({ aggregates = false, deals, role }: Answers) => {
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
  if (role) {
    client.setQueryData(orpc.workspace.get.queryKey({ input: { workspace: WORKSPACE } }), {
      ...summaryOf(role),
    });
  }
  return client;
};

const Providers = ({ children, client }: { children: ReactNode; client: QueryClient }) => (
  <QueryClientProvider client={client}>
    <PluginHostContext value={fakeHost({ components: COMPONENTS, slug: WORKSPACE })}>
      {children}
    </PluginHostContext>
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
    const html = render(FIXTURE, COMPANY, { aggregates: true, deals: OPEN_DEALS, role: "member" });
    const shown = {
      aggregateStat: [">All deals&#x27; value</span>", 'tabular-nums">15000</span>'],
      badge: ">42</span>",
      button: ">Mark as key account</button>",
      chart: '<figure aria-label="Count by stage"',
      grid: "sm:grid-cols-3",
      heading: '<h2 class="text-base font-semibold">Pipeline</h2>',
      link: [
        '<a href="/workspace/objects/deals">All deals</a>',
        '<a href="/workspace/objects/deals/42">This deal</a>',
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
    assert.ok(html.includes('aria-disabled="false"'), "the member may update records");
  });

  test("shows a placeholder where a binding is still reading", () => {
    const html = render(FIXTURE, COMPANY, { role: "member" });
    assert.ok(html.includes('data-slot="skeleton"'));
    assert.ok(!html.includes("Acme renewal"));
    assert.ok(html.includes(">Pipeline</h2>"), "literal text shows at once");
  });

  test("off a record page, what needs the record says so, and its button waits", () => {
    const html = render(FIXTURE, null, { deals: OPEN_DEALS, role: "member" });
    assert.ok(html.includes("It shows on a record&#x27;s page"));
    assert.ok(html.includes('title="It works on a record&#x27;s page"'));
    assert.ok(!html.includes("Acme renewal"));
  });

  test("a button waits for the viewer's role", () => {
    const html = render(FIXTURE, COMPANY, { deals: OPEN_DEALS });
    assert.ok(html.includes('aria-disabled="true"'));
    assert.ok(html.includes('title="Checking what your role may do"'));
  });

  test("never reads through a procedure a spec may not, whatever was stored", () => {
    const spec = uiSpecSchema.parse({
      data: { deals: { input: { object: "deals" }, procedure: "records.update" } },
      root: { data: "deals", type: "recordList" },
    });
    const html = render(spec, COMPANY, { role: "member" });
    assert.ok(html.includes("records.update writes: a binding only reads"));
  });
});

describe("a spec panel's button", () => {
  test("asks first when its write may overwrite data, then makes it in the panel's workspace", async (t) => {
    const sent: { body: string; url: string }[] = [];
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      sent.push({ body: String(init.body), url });
      return Promise.resolve(Response.json({ json: { record: { id: "7", values: {} } } }));
    });
    const opened: Parameters<typeof alertDialog.open>[] = [];
    t.mock.method(alertDialog, "open", (...args: Parameters<typeof alertDialog.open>) => {
      opened.push(args);
    });
    const client = clientWith({ aggregates: true, deals: OPEN_DEALS, role: "member" });
    const page = await mount(
      <Providers client={client}>
        <SpecPanel spec={FIXTURE} context={COMPANY} />
      </Providers>,
    );
    t.after(async () => {
      await page.unmount();
      client.clear();
    });

    const button = [...page.container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Mark as key account",
    );
    await settled(() => button?.click());
    const [title, options] = opened[0] ?? [];
    assert.equal(title, "Mark as key account?");
    assert.equal(options?.action?.variant, "destructive");
    assert.equal(sent.length, 0);

    await settled(() => options?.action?.onClick?.());
    await settledUntil(() => sent.length > 0);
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
