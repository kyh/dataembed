/**
 * The operator page is no page to anyone else. While sign-up is invite-only, the landing page offers
 * a visitor the waitlist and someone signed in their workspace; an address nobody let in is refused
 * and offered the waitlist; an operator lets it in from theirs, and it signs up.
 */
import assert from "node:assert/strict";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import type { Page } from "playwright";

import type { Person } from "../mcp-e2e/people";
import type { Check, Run } from "./harness";
import { absent, gone, open, serverHtml, shown, takeExpected } from "./harness";

/**
 * The operator page to anyone else: not found. Its 404 streams in after the page's 200, so what
 * the server sent first must not say there's a waitlist either.
 */
const noOperatorPage = async (run: Run, person: Person) => {
  const { page } = await open(run, person, OPERATOR_PATH);
  // The last check opens every page as the owner and the member, and this one is a 404 to them.
  run.visited.delete(OPERATOR_PATH);
  await shown(page.getByRole("heading", { name: "This page doesn't exist." }));
  await absent(page.getByRole("heading", { name: "Waitlist" }));
  const html = await serverHtml(person, OPERATOR_PATH);
  for (const word of ["Waitlist", "waitlist", "invite-only"]) {
    assert.ok(!html.includes(word), `the server's HTML doesn't say "${word}"`);
  }
};

/** Where the hero's call to action ends: the session arriving after the page mustn't move it. */
const belowTheCta = (page: Page) => page.getByText(/^Invite-only for now/u).boundingBox();

const landing = async (run: Run, visitor: Person) => {
  const signedOut = await open(run, visitor, "/");
  await shown(signedOut.page.getByRole("button", { exact: true, name: "Join the waitlist" }));
  await absent(signedOut.page.getByRole("link", { exact: true, name: "Open your workspace" }));
  const signedIn = await open(run, run.owner, "/");
  await shown(
    signedIn.page.getByRole("main").getByRole("link", { exact: true, name: "Open your workspace" }),
  );
  await absent(signedIn.page.getByRole("button", { exact: true, name: "Join the waitlist" }));
  assert.deepEqual(await belowTheCta(signedIn.page), await belowTheCta(signedOut.page));
};

export const waitlist: Check = {
  id: 31,
  run: async (run) => {
    await noOperatorPage(run, run.owner);
    if (run.operator === null) {
      return;
    }
    const email = `runtime-${Date.now().toString(36)}-applicant@dataembed.local`;
    const applicant: Person = {
      cookies: new Map(),
      email,
      name: "Ada Applicant",
      origin: run.origin,
    };
    await landing(run, applicant);
    const { page } = await open(run, applicant, "/auth/register");
    await shown(page.getByText(/^Invite-only for now/u));
    const register = async () => {
      await page.getByLabel("Email", { exact: true }).first().fill(email);
      await page.getByLabel("Password", { exact: true }).fill("password123");
      await page.getByRole("button", { exact: true, name: "Create account" }).click();
    };
    await register();
    const refused = page.getByRole("alert").filter({ hasText: "isn't let in yet" });
    await shown(refused);
    await refused.getByRole("button", { exact: true, name: "Join the waitlist" }).click();
    await shown(page.getByText(`You're on the list. We'll email ${email} once you're in.`));
    // The refusal is the sign-up's answer, which the browser logs as a failed request.
    assert.equal(takeExpected(run, /api\/auth\/sign-up\/email: .* 403 /u), 1, "one refusal");

    const operator = await open(run, run.operator, OPERATOR_PATH);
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
