import { execFileSync } from "node:child_process";

import { z } from "zod";

/** The account `pnpm db:seed` creates, with a workspace and its Sales demo. */
export const SEEDED_EMAIL = "dev@dataembed.local";

const deadline = () => AbortSignal.timeout(30_000);

const describeResponse = async (response: Response) => {
  const body = await response.text().catch(() => "<unreadable body>");
  const trimmed = body.replaceAll(/\s+/gu, " ").trim();

  return `HTTP ${response.status}: ${trimmed.slice(0, 400) || "<empty body>"}`;
};

/** A fresh sign-in code for `email`, minted straight into the database. */
export const mintSignInCode = (email: string) =>
  execFileSync("pnpm", ["--silent", "sign-in-code", email], { encoding: "utf-8" }).trim();

/** Signs the seeded person in through the real email-code endpoint: the session's cookie header. */
export const signIn = async (baseUrl: string) => {
  const response = await fetch(`${baseUrl}/api/auth/sign-in/email-otp`, {
    body: JSON.stringify({ email: SEEDED_EMAIL, otp: mintSignInCode(SEEDED_EMAIL) }),
    headers: { "content-type": "application/json", origin: baseUrl },
    method: "POST",
    signal: deadline(),
  });

  if (!response.ok) {
    throw new Error(
      `sign-in as ${SEEDED_EMAIL} failed: ${await describeResponse(response)}. ` +
        "Is the database seeded? (pnpm db:seed)",
    );
  }

  const cookies = response.headers.getSetCookie();

  if (cookies.length === 0) {
    throw new Error("sign-in succeeded but set no session cookie");
  }

  return cookies.map((value) => value.split(";")[0]).join("; ");
};

const workspacesSchema = z.object({
  json: z.object({ workspaces: z.array(z.object({ slug: z.string() })) }),
});

/** The slug of the signed-in person's first workspace. */
export const firstWorkspaceSlug = async (baseUrl: string, cookie: string) => {
  const response = await fetch(`${baseUrl}/api/orpc/workspaces/list`, {
    body: JSON.stringify({ json: {} }),
    headers: { "content-type": "application/json", cookie, origin: baseUrl },
    method: "POST",
    signal: deadline(),
  });

  if (!response.ok) {
    throw new Error(`workspaces.list failed: ${await describeResponse(response)}`);
  }

  const [first] = workspacesSchema.parse(await response.json()).json.workspaces;

  if (first === undefined) {
    throw new Error("the seeded person has no workspace: the seed did not run correctly");
  }

  return first.slug;
};
