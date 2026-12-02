import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { SentInvitation } from "@repo/contract/invitation/invitation-schema";
import {
  buttonNamed,
  click,
  dialogTitle,
  mount,
  pressEscape,
  settled,
  settledUntil,
  typeInto,
} from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http } from "msw";
import { useState } from "react";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { server } from "#/test/msw.ts";

import { InviteDialog } from "./invite-dialog.tsx";

const WORKSPACE = "workspace";

const SENT: SentInvitation = {
  emailDelivery: "off",
  invitation: {
    createdAt: "2026-06-01T00:00:00.000Z",
    email: "ada@example.com",
    expiresAt: "2026-06-08T00:00:00.000Z",
    id: "invitation",
    inviterName: "Grace",
    role: "member",
    url: "https://example.com/invite/invitation",
  },
};

const emailInput = () => {
  const input = document.body.querySelector('[role="dialog"] input[type="email"]');
  assert.ok(input instanceof HTMLInputElement);

  return input;
};

const mountInvite = async (t: TestContext, answer: () => Promise<Response>) => {
  const sent: string[] = [];
  const openChanges: boolean[] = [];
  server.use(
    http.post("*/api/orpc/*", async ({ request }) => {
      sent.push(request.url);

      return await answer();
    }),
  );

  const client = new QueryClient({
    defaultOptions: {
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
    },
  });

  const Members = () => {
    const [open, setOpen] = useState(true);

    return (
      <>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
        >
          Invite
        </button>
        <InviteDialog
          open={open}
          workspaceName="Acme"
          onOpenChange={(next) => {
            openChanges.push(next);
            setOpen(next);
          }}
        />
      </>
    );
  };

  const page = await mount(
    <QueryClientProvider client={client}>
      <WorkspaceSlug value={WORKSPACE}>
        <Members />
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  t.onTestFinished(async () => {
    await page.unmount();
    client.clear();
  });
  await settledUntil(() => dialogTitle() === "Invite people");

  return { openChanges, page, sent };
};

const send = async (sent: string[]) => {
  await settled(() => {
    typeInto(emailInput(), "ada@example.com");
  });
  await click(buttonNamed("Send invitation"));
  await settledUntil(() => sent.some((url) => url.endsWith("/invitations/create")));
};

describe("InviteDialog", () => {
  test("it closes while the invitation is being sent, and opens again empty", async (t) => {
    const answered = Promise.withResolvers<Response>();
    const invite = await mountInvite(t, async () => await answered.promise);

    await send(invite.sent);
    await pressEscape();
    assert.deepEqual(invite.openChanges, [false], "Escape dismisses it while sending");
    await settled(() => {
      answered.resolve(Response.json({ json: SENT }));
    });

    await click(buttonNamed("Invite", invite.page.container));
    await settledUntil(() => dialogTitle() === "Invite people");
    assert.equal(emailInput().value, "", "a reopened dialog starts over");
  });

  test("once sent it shows the link; Invite someone else starts over and Done closes", async (t) => {
    const invite = await mountInvite(
      t,
      async () => await Promise.resolve(Response.json({ json: SENT })),
    );

    await send(invite.sent);
    await settledUntil(() => dialogTitle() === "Invitation ready");
    assert.ok(document.body.textContent?.includes(SENT.invitation.url));

    await click(buttonNamed("Invite someone else"));
    await settledUntil(() => dialogTitle() === "Invite people");
    assert.equal(emailInput().value, "");

    await send(invite.sent);
    await settledUntil(() => dialogTitle() === "Invitation ready");
    await click(buttonNamed("Done"));
    assert.deepEqual(invite.openChanges, [false]);
  });

  test("a refusal of the viewer's standing leaves only Close", async (t) => {
    const invite = await mountInvite(
      t,
      async () =>
        await Promise.resolve(
          Response.json(
            {
              json: {
                code: "FORBIDDEN",
                defined: false,
                message: "Only admins invite.",
              },
            },
            { status: 403 },
          ),
        ),
    );

    await send(invite.sent);
    await settledUntil(
      () => buttonNamed("Close", emailInput().form ?? document.body) !== undefined,
    );
    assert.ok(document.body.textContent?.includes("Only admins invite."));
    const { form } = emailInput();
    assert.ok(form);
    assert.equal(buttonNamed("Send invitation"), undefined);
    assert.equal(buttonNamed("Cancel"), undefined);
    assert.equal(emailInput().disabled, true);

    await click(buttonNamed("Close", form));
    assert.deepEqual(invite.openChanges, [false]);
  });
});
