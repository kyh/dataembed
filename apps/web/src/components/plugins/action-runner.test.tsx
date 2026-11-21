import {
  buttonNamed,
  dialogTitle,
  mount,
  pressEscape,
  settled,
  settledUntil,
} from "@/test/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { toast } from "@repo/ui/components/sonner";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { useActionRunner } from "./action-runner";

const WORKSPACE = "workspace";

const actionInfo = (id: string, title: string) =>
  ({
    description: `${title} the workspace.`,
    icon: "box",
    id,
    input: { properties: {}, type: "object" },
    pluginId: "runner-kit",
    requires: [],
    target: "workspace",
    title,
  }) satisfies PluginActionInfo;

const PING = actionInfo("ping", "Ping");
const OTHER = actionInfo("other", "Other");

const Runner = () => {
  const { dialog, run } = useActionRunner(null);

  return (
    <>
      <button type="button" onClick={() => run(PING, {})}>
        Run ping
      </button>
      <button type="button" onClick={() => run(OTHER, {})}>
        Run other
      </button>
      {dialog}
    </>
  );
};

const click = (name: string) =>
  settled(() => {
    const button = buttonNamed(name);
    assert.ok(button, `a ${name} button`);
    button.click();
  });

const isRunning = (name: string) => buttonNamed(name)?.getAttribute("aria-disabled") === "true";

const holdRequests = (t: TestContext) => {
  const sent: { answer: (response: Response) => void; body: string; url: string }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    sent.push({ answer: resolve, body: String(init.body), url });

    return promise;
  });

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
  t.after(async () => {
    await page.unmount();
    page.container.remove();
    client.clear();
  });
};

describe("useActionRunner", () => {
  test("a run asks first, sends one request, holds while it runs, and closes once done", async (t) => {
    const sent = holdRequests(t);
    const toasts: string[] = [];
    t.mock.method(toast, "success", (message: string) => {
      toasts.push(message);

      return message;
    });
    await mountRunner(t);

    await click("Run ping");
    assert.equal(sent.length, 0, "nothing runs before it's confirmed");
    assert.equal(dialogTitle(), "Ping");

    await click("Ping");
    await settledUntil(() => sent.length > 0);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/plugins\/runAction$/u);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? "null").json, {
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
    assert.deepEqual(toasts, ["Pinged"]);
  });

  test("a refused run leaves the dialog open with its input, to try again", async (t) => {
    const sent = holdRequests(t);
    await mountRunner(t);

    await click("Run ping");
    await click("Ping");
    await settledUntil(() => sent.length === 1);

    const refuse = (index: number) =>
      settled(() =>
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
    const sent = holdRequests(t);
    const companies = makeObject({ labelPlural: "Companies", slug: "companies" });

    const industry = makeAttribute({
      config: { ai: { prompt: "The industry" } },
      label: "Industry",
      objectId: companies.id,
      slug: "industry",
    });

    const fill = {
      ...actionInfo("fill-column", "Fill with AI"),
      pluginId: "ai-enrich",
      target: "attribute",
    } satisfies PluginActionInfo;

    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });

    client.setQueryData(orpc.workspace.get.queryKey({ input: { workspace: WORKSPACE } }), ADMIN);
    client.setQueryData(
      orpc.objects.get.queryKey({ input: { object: companies.slug, workspace: WORKSPACE } }),
      { attributes: [industry], object: companies, views: [] },
    );

    const page = await mount(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>
            <FillRunner action={fill} attributeId={industry.id} object={companies} />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    );

    document.body.append(page.container);
    t.after(async () => {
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
    await settledUntil(() => sent.some(({ url }) => url.endsWith("/plugins/runAction")));
    assert.ok(
      sent.some(({ url }) => url.endsWith("/attributes/update")),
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
  attributeId,
  object,
}: {
  action: PluginActionInfo;
  attributeId: string;
  object: CrmObject;
}) => {
  const { dialog, run } = useActionRunner(object);

  return (
    <>
      <button type="button" onClick={() => run(action, { attributeId, object: object.slug })}>
        Fill
      </button>
      {dialog}
    </>
  );
};
