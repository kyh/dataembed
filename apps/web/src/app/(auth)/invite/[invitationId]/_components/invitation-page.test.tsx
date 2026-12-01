import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { InvitationDetail } from "@repo/contract/invitation/invitation-schema";
import { buttonNamed, mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, test, vi } from "vitest";

import { orpc } from "#/orpc/client.ts";

// oxlint-disable-next-line landmines-testing/no-test-doubles -- stands in for the server, before the component's client loads
vi.stubGlobal("fetch", async () => await Promise.resolve(Response.json({ success: true })));

const { InvitationPage } = await import("./invitation-page.tsx");

const INVITATION: InvitationDetail = {
  alreadyMember: false,
  expiresAt: "2030-01-01T00:00:00.000Z",
  forYou: false,
  id: "inv_1",
  invitedEmailHint: "g***@example.com",
  inviterEmail: null,
  inviterName: "Ada",
  role: "member",
  status: "open",
  workspaceName: "Acme",
  workspaceSlug: null,
};

const spins = (button: HTMLButtonElement) => button.querySelector('[data-slot="spinner"]') !== null;

describe("InvitationPage", () => {
  test("switching accounts stays busy while the browser leaves, until Back restores the page", async (t) => {
    const left: string[] = [];
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom can't navigate: records where the page sends the browser
    vi.spyOn(window.location, "assign").mockImplementation((url) => {
      left.push(String(url));
    });

    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });

    client.setQueryData(
      orpc.invitations.get.queryKey({ input: { invitationId: INVITATION.id } }),
      INVITATION,
    );

    const page = await mount(
      <QueryClientProvider client={client}>
        <InvitationPage email="ada@example.com" invitationId={INVITATION.id} />
      </QueryClientProvider>,
    );

    t.onTestFinished(async () => {
      await page.unmount();
      client.clear();
    });
    const switchAccount = buttonNamed("Sign in with another account", page.container);
    assert.ok(switchAccount, "a button to switch accounts");

    await settled(() => {
      switchAccount.click();
    });
    await settledUntil(() => left.length > 0);
    assert.deepEqual(left, ["/auth/login?next=%2Finvite%2Finv_1"]);
    assert.ok(spins(switchAccount), "busy while the sign-in page loads");

    await settled(() => {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: true });
      window.dispatchEvent(event);
    });
    assert.equal(spins(switchAccount), false, "the restored page offers it again");
  });
});
