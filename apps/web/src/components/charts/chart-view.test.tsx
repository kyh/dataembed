import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { ORPCError } from "@orpc/client";
import type { ChartOptions } from "@repo/bundled-plugins/core-views";
import type { AggregateResult } from "@repo/contract/record/aggregate-schema";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, Fragment } from "react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, test } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import { ChartView } from "./chart-view.tsx";

const WORKSPACE = "acme";
const NAME = makeField({ label: "Name", slug: "name" });

const CLOSED = makeField({
  filterVariant: "date",
  label: "Closed",
  slug: "closed",
  type: "date",
});

const AMOUNT = makeField({
  filterVariant: "number",
  label: "Amount",
  slug: "amount",
  type: "currency",
});

const NOTES = makeField({ filterVariant: "none", label: "Notes", slug: "notes", type: "json" });
const FIELDS = [NAME, CLOSED, AMOUNT, NOTES];
const OBJECT = makeObject();

const OPTIONS: ChartOptions = {
  bucket: "quarter",
  groupBy: CLOSED.id,
  kind: "line",
  measure: AMOUNT.id,
  measureFn: "sum",
};

const QUERY = {
  filter: { conditions: [], join: "and" as const },
  search: "",
  sorts: [],
  timeZone: "Europe/Berlin",
};

const RESULT: AggregateResult = {
  groups: [{ keys: ["2024-01-01"], values: [1200] }],
  referenceLabels: {},
  truncated: true,
};

const Pass = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children);
const Table = ({ notice }: { notice?: ReactNode }) => <div data-table="">{notice}</div>;

type Answer = AggregateResult | ORPCError<string, unknown> | null;

const clientWith = (result: Answer) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity } },
  });

  const input = aggregateRecordsInput.parse({
    filter: QUERY.filter,
    groupBy: [{ field: CLOSED.id, bucket: "quarter" }],
    measures: [{ field: AMOUNT.id, fn: "sum" }],
    object: OBJECT.slug,
    search: QUERY.search,
    timeZone: QUERY.timeZone,
  });

  const aggregate = orpc.records.aggregate.queryOptions({
    input: { ...input, workspace: WORKSPACE },
  });

  if (result instanceof ORPCError) {
    const query = client.getQueryCache().build(client, aggregate);
    query.setState({ ...query.state, error: result, status: "error" });
  } else if (result) {
    client.setQueryData(aggregate.queryKey, result);
  }

  client.setQueryData(
    orpc.objects.get.queryKey({ input: { object: OBJECT.slug, workspace: WORKSPACE } }),
    { fields: FIELDS, object: OBJECT, views: [] },
  );

  return client;
};

const render = (options: ChartOptions | null, result: Answer = RESULT) => {
  const client = clientWith(result);

  try {
    return renderToString(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <PluginHostContext value={fakeHost({ slug: WORKSPACE })}>
            <ChartView
              fields={FIELDS}
              config={emptyViewConfig()}
              Header={Pass}
              object={OBJECT}
              objects={new Map()}
              onConfigChange={() => {}}
              onEditField={() => {}}
              onOptionsChange={() => {}}
              onSelectionChange={() => {}}
              options={options}
              Original={Table}
              query={QUERY}
              view={{
                config: emptyViewConfig(),
                id: "value",
                mine: [],
                name: "Value",
                objectId: OBJECT.id,
                position: 0,
                type: "chart",
                typeState: "available",
              }}
            />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
  }
};

describe("the chart view", () => {
  test("charts the view's records by its options, and says when it shows only some groups", () => {
    const html = render(OPTIONS);
    assert.ok(!html.includes("data-table"));

    for (const picked of [
      "Chart: Line",
      "Group by: Closed",
      "By: Quarter",
      "Measure: Sum",
      "Of: Amount",
    ]) {
      assert.ok(html.includes(picked), picked);
    }

    assert.ok(html.includes('<figure aria-label="Sum of Amount by Closed"'));
    assert.ok(html.includes("More groups match than the chart shows."));
  });

  test("a failed aggregate read says so, with Try again", () => {
    const html = render(OPTIONS, new ORPCError("SERVICE_UNAVAILABLE", { message: "boom" }));
    assert.ok(html.includes(">boom<"));
    assert.ok(html.includes(">Try again</button>"));
    assert.ok(!html.includes("<figure"));
  });

  test("counts until its function has a number field to measure", () => {
    const html = render({ ...OPTIONS, measure: NAME.id }, null);
    assert.ok(html.includes("Measure: Count"));
    assert.ok(!html.includes("Of: "));
  });

  test("shows the table with a picker when its group-by field is gone or can't group", () => {
    for (const options of [null, { ...OPTIONS, groupBy: NOTES.id }]) {
      const html = render(options);
      assert.ok(html.includes("data-table"));
      assert.ok(html.includes("This chart&#x27;s group-by field is gone."));
    }
  });
});
