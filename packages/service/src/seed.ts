// Signs up through better-auth, so the sign-up hook makes the dev workspace exactly as anyone's.
import { db } from "@repo/db/drizzle-client";

import { getAuth } from "./auth/auth";
import { createSample } from "./crm/data-sources";
import { sampleAvailable } from "./sample/sample-database";
import { approveAddress } from "./waitlist/waitlist";
import { createWorkspaceContext } from "./workspace/workspace-context";

const DEV_EMAIL = "dev@dataembed.local";
const DEV_PASSWORD = "password123";
const DEV_NAME = "Dev User";

const seed = async () => {
  const existing = await db.query.user.findFirst({ where: { email: DEV_EMAIL } });

  let userId: string;
  if (existing) {
    userId = existing.id;
    console.log(`  ✓ user ${DEV_EMAIL} already exists`);
  } else {
    // Let in first: with operators listed locally, sign-up is invite-only.
    await approveAddress(DEV_EMAIL, null);
    const { user } = await getAuth().api.signUpEmail({
      body: { email: DEV_EMAIL, name: DEV_NAME, password: DEV_PASSWORD },
    });
    userId = user.id;
    console.log(`  ✓ created ${DEV_EMAIL} (password: ${DEV_PASSWORD})`);
  }

  // Sign-up only logs a workspace it failed to make, so the seed checks for it.
  const membership = await db.query.member.findFirst({ where: { userId } });
  const workspace = membership
    ? await db.query.organization.findFirst({ where: { id: membership.organizationId } })
    : undefined;
  if (!workspace) {
    throw new Error(`${DEV_EMAIL} has no workspace: sign-up didn't make one (see its log line)`);
  }
  console.log(`  ✓ workspace /${workspace.slug}`);
  if (sampleAvailable()) {
    const { dataSource } = await createSample(
      createWorkspaceContext({
        actor: { id: userId, name: DEV_NAME, type: "user" },
        organizationId: workspace.id,
        role: "owner",
        userId,
      }),
    );
    console.log(`  ✓ sample database "${dataSource.name}"`);
  }
};

// Exits explicitly: the database client's open connections would otherwise keep it running.
try {
  await seed();
  process.exit(0);
} catch (error: unknown) {
  console.error(error);
  process.exit(1);
}
