import assert from "node:assert/strict";

import { OPERATOR_PATH } from "@repo/contract/waitlist/waitlist-schema";
import { mintSignInCode } from "@repo/service/auth/sign-in-code";
import type { Page } from "playwright";

import type { Person } from "../mcp-e2e/people";
import type { Check, Run } from "./harness";
import { absent, gone, open, serverHtml, shown, takeExpected } from "./harness";

const noOperatorPage = async (run: Run, person: Person) => {
  const { page } = await open(run, person, OPERATOR_PATH);
  run.visited.delete(OPERATOR_PATH);
  await shown(page.getByRole("heading", { name: "This page doesn't exist." }));
  await absent(page.getByRole("heading", { name: "Waitlist" }));
  const html = await serverHtml(person, OPERATOR_PATH);

  for (const word of ["Waitlist", "waitlist", "invite-only"]) {
    assert.ok(!html.includes(word), `the server's HTML doesn't say "${word}"`);
  }
};

const belowTheCta = async (page: Page) =>
  await page.getByText(/^Invite-only for now/u).boundingBox();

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

  const hero = signedOut.page.getByRole("main");
  const join = hero.getByRole("button", { exact: true, name: "Join the waitlist" }).first();
  await hero.getByLabel("Email", { exact: true }).first().fill("typo@dataembed");
  await join.click();
  await shown(hero.getByText("Invalid email address"));
  await hero.getByLabel("Email", { exact: true }).first().fill(visitor.email);
  await join.click();
  await shown(hero.getByText(`You're on the list. We'll email ${visitor.email} once you're in.`));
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
      await page.getByLabel("Name", { exact: true }).fill(applicant.name);
      await page.getByLabel("Email", { exact: true }).first().fill(email);
      await page.getByRole("button", { exact: true, name: "Continue with email" }).click();
    };

    await register();
    const refused = page.getByRole("alert").filter({ hasText: "isn't let in yet" });
    await shown(refused);
    await refused.getByRole("button", { exact: true, name: "Join the waitlist" }).click();
    await shown(page.getByText(`You're on the list. We'll email ${email} once you're in.`));
    assert.equal(
      takeExpected(run, /api\/auth\/email-otp\/send-verification-otp: .* 403 /u),
      1,
      "one refusal",
    );

    const operator = await open(run, run.operator, OPERATOR_PATH);
    run.visited.delete(OPERATOR_PATH);
    const waiting = operator.page.getByRole("region", { name: /^Waiting/u });
    await waiting.getByRole("button", { exact: true, name: `Let in ${email}` }).click();
    await gone(waiting.getByText(email, { exact: true }));
    const letIn = operator.page.getByRole("region", { name: /^Let in/u });
    await shown(letIn.getByRole("row").filter({ hasText: email }).getByText("Not yet"));

    await page.reload();
    await register();
    const code = page.getByLabel("Sign-in code", { exact: true });
    await shown(code);
    await code.pressSequentially(await mintSignInCode(email));
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    await operator.page.reload();
    await shown(letIn.getByRole("row").filter({ hasText: email }).getByText("Signed up"));
  },
  title: "The waitlist",
};
