import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { Allowance } from "@repo/contract/allowance/allowance-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { buttonNamed, click, mount, settledUntil } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { Suspense } from "react";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { fakeFetch } from "#/test/fake-fetch.ts";

import { AllowanceList } from "./allowance-list.tsx";

const WORKSPACE = "acme-k3x9q0";

const ALLOWANCE: Allowance = {
  agent: { apiKeyId: "key-1", kind: "api_key" },
  createdAt: "2026-11-09T10:00:00.000Z",
  createdByName: "Ada",
  id: "11111111-1111-4111-8111-111111111111",
  procedure: "records.delete",
};

const rpcSchema = z.object({ json: z.unknown() });

const summaryAs = (role: MemberRole) =>
  ({
    dataSourceCount: 0,
    objectCount: 0,
    optionalPluginsOn: 0,
    ownDataSourceCount: 0,
    workspace: { id: "workspace", name: "Acme", role, slug: WORKSPACE },
  }) satisfies WorkspaceSummary;

const show = async (t: TestContext, role: MemberRole) => {
  const revoked: unknown[] = [];
  fakeFetch(async (url: string, init: RequestInit) => {
    if (url.endsWith("/allowances/revoke")) {
      revoked.push(rpcSchema.parse(await new Response(init.body).json()).json);

      return await Promise.resolve(Response.json({ json: { allowance: ALLOWANCE } }));
    }

    return await Promise.resolve(Response.json({ json: summaryAs(role) }));
  });
  const client = createQueryClient();
  client.setDefaultOptions({
    ...client.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });

  const page = await mount(
    <QueryClientProvider client={client}>
      <WorkspaceSlug value={WORKSPACE}>
        <PluginHostContext value={fakeHost({ orpc, slug: WORKSPACE })}>
          <Suspense>
            <AllowanceList agentName="Cleanup script" allowances={[ALLOWANCE]} />
          </Suspense>
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  t.onTestFinished(async () => {
    await page.unmount();
    client.clear();
  });
  await settledUntil(() => page.container.textContent?.includes("Always allowed"));

  return { client, container: page.container, revoked };
};

describe("a key's or an app's allowances", () => {
  test("each names its tool; an owner or admin revokes it in one click", async (t) => {
    const { client, container, revoked } = await show(t, "admin");
    assert.match(container.textContent ?? "", /Always allowed: Delete records/u);
    await click(buttonNamed("Revoke always allowing Delete records", container));
    await settledUntil(() => revoked.length === 1 && client.isMutating() === 0);
    assert.deepEqual(revoked, [{ allowanceId: ALLOWANCE.id, workspace: WORKSPACE }]);
  });

  test("a member sees them, with nothing to revoke", async (t) => {
    const { container } = await show(t, "member");
    assert.match(container.textContent ?? "", /Always allowed: Delete records/u);
    assert.equal(container.querySelector("button"), null);
  });
});
