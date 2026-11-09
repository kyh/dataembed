import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { WorkspaceSlug } from "@/components/app/workspace-provider";

import { RecordKeyForm } from "./record-key-form";

const WORKSPACE = "workspace";

describe("RecordKeyForm", () => {
  test("Save key asks first, saying the key can't be changed, and only then sets it", async (t) => {
    const object = makeObject({ labelSingular: "Person", primaryKey: null });
    const sent: { body: string; url: string }[] = [];
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      sent.push({ body: String(init.body), url });
      return Promise.resolve(Response.json({ json: { object } }));
    });
    const opened: Parameters<typeof alertDialog.open>[] = [];
    t.mock.method(alertDialog, "open", (...args: Parameters<typeof alertDialog.open>) => {
      opened.push(args);
    });
    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });
    const page = await mount(
      <QueryClientProvider client={client}>
        <WorkspaceSlug value={WORKSPACE}>
          <RecordKeyForm
            object={object}
            attributes={[
              makeAttribute({ label: "Email", slug: "email" }),
              makeAttribute({ label: "Name", position: 1, slug: "name" }),
            ]}
          />
        </WorkspaceSlug>
      </QueryClientProvider>,
    );
    // A form submits only while it's in the document.
    document.body.append(page.container);
    t.after(async () => {
      await page.unmount();
      page.container.remove();
      client.clear();
    });

    const email = page.container.querySelector('[role="checkbox"]');
    assert.ok(email instanceof HTMLElement);
    await settled(() => email.click());
    const save = [...page.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Save key",
    );
    await settled(() => save?.click());
    await settledUntil(() => opened.length > 0);
    const [title, options] = opened[0] ?? [];
    assert.equal(title, "Save this record key?");
    assert.equal(
      options?.description,
      "Email will identify each person. A key can't be changed once it's saved.",
    );
    assert.equal(sent.length, 0, "nothing is saved before the confirmation");

    await settled(() => options?.action?.onClick?.());
    await settledUntil(() => sent.length > 0);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/objects\/setKey$/u);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? "null").json, {
      object: object.id,
      primaryKey: ["email"],
      workspace: WORKSPACE,
    });
  });
});
