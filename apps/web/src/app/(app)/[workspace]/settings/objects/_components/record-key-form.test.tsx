import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { jsonValueSchema } from "@repo/contract/value/value-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { makeField, makeObject } from "@repo/plugin-sdk/testing";
import { GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import { buttonNamed, mount, settled, settledUntil, shownAlert } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, test } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { server } from "#/test/msw.ts";

import { RecordKeyForm } from "./record-key-form.tsx";

const rpcBodySchema = z.object({ json: jsonValueSchema });

const WORKSPACE = "workspace";

describe("RecordKeyForm", () => {
  test("Save key asks first, saying the key can't be changed, and only then sets it", async (t) => {
    const object = makeObject({ labelSingular: "Person", keyColumns: null });
    const sent: { body: JsonValue; url: string }[] = [];
    server.use(
      http.post("*/api/orpc/*", async ({ request }) => {
        sent.push({ body: rpcBodySchema.parse(await request.json()).json, url: request.url });

        return HttpResponse.json({ json: { object } });
      }),
    );

    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });

    const page = await mount(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <RecordKeyForm
            object={object}
            fields={[
              makeField({ label: "Email", slug: "email" }),
              makeField({ label: "Name", position: 1, slug: "name" }),
            ]}
          />
        </WorkspaceSlug>
        <GlobalAlertDialog />
      </QueryClientProvider>,
    );

    document.body.append(page.container);
    t.onTestFinished(async () => {
      await page.unmount();
      page.container.remove();
      client.clear();
    });

    const email = page.container.querySelector('[role="checkbox"]');
    assert.ok(email instanceof HTMLElement);
    await settled(() => {
      email.click();
    });
    await settled(() => buttonNamed("Save key", page.container)?.click());
    await settledUntil(() => shownAlert() !== null);
    const asking = shownAlert();
    assert.ok(asking);
    assert.equal(asking.querySelector("h2")?.textContent, "Save this record key?");
    assert.equal(
      asking.querySelector("p")?.textContent,
      "Email will identify each person. A key can't be changed once it's saved.",
    );
    assert.equal(sent.length, 0, "nothing is saved before the confirmation");

    await settled(() => buttonNamed("Save key", asking)?.click());
    await settledUntil(() => sent.length > 0);
    await settledUntil(() => shownAlert() === null);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/objects\/setKey$/u);
    assert.deepEqual(sent[0]?.body, {
      object: object.id,
      keyColumns: ["email"],
      workspace: WORKSPACE,
    });
  });
});
