import { buttonNamed, mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { InvitationDetails } from "@repo/contract/workspace/workspace-schema";
import { orpc } from "@/orpc/client";

// better-auth's client keeps the `fetch` there was when it was made: stubbed before the view loads.
mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ success: true })));
const { InvitationView } = await import("./invitation-view");

const INVITATION: InvitationDetails = {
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

describe("InvitationView", () => {
  test("switching accounts stays busy while the browser leaves, until Back restores the page", async (t) => {
    const left: string[] = [];
    t.mock.method(window.location, "assign", (href: string) => {
      left.push(href);
    });
    const client = new QueryClient({
      defaultOptions: { mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false } },
    });
    client.setQueryData(
      orpc.workspace.invitation.queryKey({ input: { id: INVITATION.id } }),
      INVITATION,
    );
    const page = await mount(
      <QueryClientProvider client={client}>
        <InvitationView email="ada@example.com" id={INVITATION.id} />
      </QueryClientProvider>,
    );
    t.after(async () => {
      await page.unmount();
      client.clear();
    });
    const switchAccount = buttonNamed("Sign in with another account", page.container);
    assert.ok(switchAccount, "a button to switch accounts");

    await settled(() => switchAccount.click());
    await settledUntil(() => left.length > 0);
    assert.deepEqual(left, ["/auth/login?next=%2Finvite%2Finv_1"]);
    assert.ok(spins(switchAccount), "busy while the sign-in page loads");

    await settled(() => {
      // happy-dom's PageTransitionEvent is a plain Event, which drops `persisted`.
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: true });
      window.dispatchEvent(event);
    });
    assert.equal(spins(switchAccount), false, "the restored page offers it again");
  });
});
