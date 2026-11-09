/**
 * Invite-only sign-up: an address nobody let in is refused and offered the waitlist; an operator
 * lets it in from theirs, and it signs up. With sign-up open, the operator page is no page.
 */
import assert from "node:assert/strict";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";

import type { Person } from "../mcp-e2e/people";
import { browserFetch } from "../mcp-e2e/people";
import type { Check } from "./harness";
import { gone, open, shown, takeExpected } from "./harness";

export const waitlist: Check = {
  id: 31,
  run: async (run) => {
    if (run.operator === null) {
      // Its not-found streams in after the page's 200, so the page says it, not the status.
      const answer = await browserFetch(run.owner, OPERATOR_PATH);
      const html = await answer.text();
      assert.ok(html.includes("This page doesn"), "only an operator finds the operator page");
      assert.ok(!html.includes("Nobody is waiting"), "and nobody else sees the waitlist");
      return;
    }
    const email = `runtime-${Date.now().toString(36)}-applicant@dataembed.local`;
    const applicant: Person = {
      cookies: new Map(),
      email,
      name: "Ada Applicant",
      origin: run.origin,
    };
    const { page } = await open(run, applicant, "/auth/register");
    await shown(page.getByText(/^Invite-only for now/u));
    const register = async () => {
      await page.getByLabel("Email", { exact: true }).first().fill(email);
      await page.getByLabel("Password", { exact: true }).fill("password123");
      await page.getByRole("button", { exact: true, name: "Register" }).click();
    };
    await register();
    const refused = page.getByRole("alert").filter({ hasText: "isn't let in yet" });
    await shown(refused);
    await refused.getByRole("button", { exact: true, name: "Join the waitlist" }).click();
    await shown(page.getByText(`You're on the list. We'll email ${email} once you're in.`));
    // The refusal is the sign-up's answer, which the browser logs as a failed request.
    assert.equal(takeExpected(run, /api\/auth\/sign-up\/email: .* 403 /u), 1, "one refusal");

    const operator = await open(run, run.operator, OPERATOR_PATH);
    // The last check opens every page as the owner and the member, and this one is a 404 to them.
    run.visited.delete(OPERATOR_PATH);
    const waiting = operator.page.getByRole("region", { name: /^Waiting/u });
    await waiting.getByRole("button", { exact: true, name: `Let in ${email}` }).click();
    await gone(waiting.getByText(email, { exact: true }));
    const letIn = operator.page.getByRole("region", { name: /^Let in/u });
    await shown(letIn.getByRole("row").filter({ hasText: email }).getByText("Not yet"));

    await page.reload();
    await register();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    await operator.page.reload();
    await shown(letIn.getByRole("row").filter({ hasText: email }).getByText("Signed up"));
  },
  title: "The waitlist",
};
