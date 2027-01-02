import { db } from "@repo/db/drizzle-client";
import { getAuth } from "@repo/service/auth/auth";
import { mintSignInCode } from "@repo/service/auth/sign-in-code";
import { connectDemo } from "@repo/service/data-source/data-sources";
import { approveAddress } from "@repo/service/waitlist/waitlist";
import { sessionWorkspace } from "@repo/service/workspace/workspace-context";

const DEV_EMAIL = "dev@dataembed.local";
const DEV_NAME = "Dev User";

const seed = async () => {
  const existing = await db.query.users.findFirst({ where: { email: DEV_EMAIL } });

  let userId: string;

  if (existing) {
    userId = existing.id;
    console.log(`  ✓ user ${DEV_EMAIL} already exists`);
  } else {
    await approveAddress(DEV_EMAIL, null);

    const { user } = await getAuth().api.signInEmailOTP({
      body: { email: DEV_EMAIL, name: DEV_NAME, otp: await mintSignInCode(DEV_EMAIL) },
    });

    userId = user.id;
    console.log(`  ✓ created ${DEV_EMAIL} (the dev server prints its sign-in code)`);
  }

  const membership = await db.query.members.findFirst({ where: { userId } });

  const workspace = membership
    ? await db.query.workspaces.findFirst({ where: { id: membership.workspaceId } })
    : undefined;

  if (!workspace) {
    throw new Error(`${DEV_EMAIL} has no workspace: sign-up didn't make one (see its log line)`);
  }

  console.log(`  ✓ workspace /${workspace.slug}`);

  const { dataSource } = await connectDemo(
    sessionWorkspace({ id: userId, name: DEV_NAME }, workspace.id, "owner"),
    "demos/power-projects",
  );

  console.log(`  ✓ demo database "${dataSource.name}"`);
};

try {
  await seed();
  process.exit(0);
} catch (error: unknown) {
  console.error(error);
  process.exit(1);
}
