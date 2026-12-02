import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import {
  buttonNamed,
  dialogTitle,
  mount,
  pressEscape,
  settled,
  settledUntil,
} from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import { toast } from "sonner";
import { describe, test, vi } from "vitest";
import type { TestContext } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { rpc, server } from "#/test/msw.ts";

import { useActionRunner } from "./action-runner.tsx";

const rpcBodySchema = z.object({ json: jsonValueSchema });

const WORKSPACE = "workspace";

const actionSummary = (id: string, title: string) =>
  ({
    description: `${title} the workspace.`,
    icon: "box",
    id,
    input: { properties: {}, type: "object" },
    pluginId: "runner-kit",
    requires: [],
    target: "workspace",
    title,
  }) satisfies PluginActionSummary;

const PING = actionSummary("ping", "Ping");
const OTHER = actionSummary("other", "Other");

const Runner = () => {
  const { dialog, run } = useActionRunner(null);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          run(PING, {});
        }}
      >
        Run ping
      </button>
      <button
        type="button"
        onClick={() => {
          run(OTHER, {});
        }}
      >
        Run other
      </button>
      {dialog}
    </>
  );
};

const click = async (name: string) => {
  await settled(() => {
    const button = buttonNamed(name);
    assert.ok(button, `a ${name} button`);
    button.click();
  });
};

const isRunning = (name: string) => buttonNamed(name)?.getAttribute("aria-disabled") === "true";

const holdRequests = () => {
  const sent: { answer: (response: Response) => void; body: JsonValue; url: string }[] = [];

  const held = async ({ request }: { request: Request }) => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    sent.push({
      answer: resolve,
      body: rpcBodySchema.parse(await request.json()).json,
      url: request.url,
    });

    return await promise;
  };

  server.use(rpc("actions", "run", held), rpc("fields", "update", held));

  return sent;
};

const mountRunner = async (t: TestContext) => {
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
  });

  const page = await mount(
    <QueryClientProvider client={client}>
      <WorkspaceSlug value={WORKSPACE}>
        <Runner />
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  document.body.append(page.container);
  t.onTestFinished(async () => {
    await page.unmount();
    page.container.remove();
    client.clear();
  });
};

describe("useActionRunner", () => {
  test("a run asks first, sends one request, holds while it runs, and closes once done", async (t) => {
    const sent = holdRequests();
    const toasts = vi.spyOn(toast, "success");
    await mountRunner(t);

    await click("Run ping");
    assert.equal(sent.length, 0, "nothing runs before it's confirmed");
    assert.equal(dialogTitle(), "Ping");

    await click("Ping");
    await settledUntil(() => sent.length > 0);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/actions\/run$/u);
    assert.deepEqual(sent[0]?.body, {
      actionId: "ping",
      input: {},
      pluginId: "runner-kit",
      target: {},
      workspace: WORKSPACE,
    });

    await click("Run other");
    await pressEscape();
    await click("Ping");
    assert.equal(sent.length, 1, "one request while it runs");
    assert.equal(dialogTitle(), "Ping");
    assert.ok(isRunning("Ping"), "its submit shows it's running");

    await settled(() =>
      sent[0]?.answer(Response.json({ json: { data: null, kind: "result", message: "Pinged" } })),
    );
    await settledUntil(() => dialogTitle() === null);
    assert.equal(toasts.mock.calls.length, 1);
    assert.equal(toasts.mock.calls[0]?.[0], "Pinged");
  });

  test("a refused run leaves the dialog open with its input, to try again", async (t) => {
    const sent = holdRequests();
    await mountRunner(t);

    await click("Run ping");
    await click("Ping");
    await settledUntil(() => sent.length === 1);

    const refuse = async (index: number) => {
      await settled(() =>
        sent[index]?.answer(
          Response.json(
            {
              json: {
                code: "BAD_REQUEST",
                defined: false,
                message: "Ping can't run here.",
                status: 400,
              },
            },
            { status: 400 },
          ),
        ),
      );
    };

    await refuse(0);
    await settledUntil(() => buttonNamed("Ping") !== undefined && !isRunning("Ping"));
    assert.equal(dialogTitle(), "Ping");

    await click("Ping");
    await settledUntil(() => sent.length === 2);
    await refuse(1);
    await settledUntil(() => !isRunning("Ping"));
    await pressEscape();
    await settledUntil(() => dialogTitle() === null);
  });

  test("Fill with AI starts its job at once, so the prompt's save can't strand it", async (t) => {
    const sent = holdRequests();
    const companies = makeObject({ labelPlural: "Companies", slug: "companies" });

    const industry = makeField({
      config: { ai: { prompt: "The industry" } },
      label: "Industry",
      objectId: companies.id,
      slug: "industry",
    });

    const fill = {
      ...actionSummary("fill-column", "Fill with AI"),
      pluginId: "ai-fill",
      target: "field",
    } satisfies PluginActionSummary;

    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });

    const stored = { fields: [industry], object: companies, views: [] };
    client.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace: WORKSPACE } }), ADMIN);
    client.setQueryData(
      orpc.objects.get.queryKey({ input: { object: companies.slug, workspace: WORKSPACE } }),
      stored,
    );
    server.use(
      rpc("workspaces", "get", () => HttpResponse.json({ json: ADMIN })),
      rpc("objects", "get", () => HttpResponse.json({ json: stored })),
    );

    const page = await mount(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>
            <FillRunner action={fill} fieldId={industry.id} object={companies} />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    );

    document.body.append(page.container);
    t.onTestFinished(async () => {
      await page.unmount();
      page.container.remove();
      client.clear();
    });

    await click("Fill");
    const prompt = document.body.querySelector('[role="dialog"] textarea');
    assert.ok(prompt instanceof HTMLTextAreaElement);
    await settled(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        prompt,
        "The industry, in two words",
      );
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Fill with AI");
    await settledUntil(() => sent.some(({ url }) => url.endsWith("/actions/run")));
    assert.ok(
      sent.some(({ url }) => url.endsWith("/fields/update")),
      "the prompt is saved",
    );

    await pressEscape();
    assert.equal(dialogTitle(), "Fill with AI", "it holds while the job starts");
  });
});

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 1,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: WORKSPACE },
};

const FillRunner = ({
  action,
  fieldId,
  object,
}: {
  action: PluginActionSummary;
  fieldId: string;
  object: CrmObject;
}) => {
  const { dialog, run } = useActionRunner(object);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          run(action, { field: fieldId, object: object.slug });
        }}
      >
        Fill
      </button>
      {dialog}
    </>
  );
};
