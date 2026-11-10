// Addresses are stored lower-cased, one row each; `auth/sign-up-gate.ts` lets an approved one in.
import type {
  WaitlistApproved,
  WaitlistEntries,
  WaitlistEntry,
  WaitlistOutcome,
  WaitlistStatus,
} from "@repo/contract/waitlist/waitlist-schema";
import type { SQL } from "@repo/db";
import { and, asc, desc, eq, exists, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import { APP_URL } from "../auth/app-url";
import type { EmailMessage } from "../auth/send-email";
import { deliverEmail } from "../auth/send-email";

const byAddress = (email: string) => eq(sql`lower(${waitlist.email})`, email.toLowerCase());

export const joinWaitlist = async (email: string) => {
  await db.insert(waitlist).values({ email: email.toLowerCase() }).onConflictDoNothing();
};

/** Whether this let it in, or found it let in already. `approvedBy` null: the dev seed. */
export const approveAddress = async (
  email: string,
  approvedBy: string | null,
): Promise<WaitlistOutcome["kind"]> => {
  const approval = {
    approvedAt: new Date(),
    approvedBy,
    status: "approved",
  } satisfies Partial<typeof waitlist.$inferInsert>;
  const added = await db
    .insert(waitlist)
    .values({ ...approval, email: email.toLowerCase() })
    .onConflictDoNothing()
    .returning({ id: waitlist.id });
  if (added.length > 0) {
    return "approved";
  }
  const approved = await db
    .update(waitlist)
    .set(approval)
    .where(and(byAddress(email), eq(waitlist.status, "pending")))
    .returning({ id: waitlist.id });
  return approved.length > 0 ? "approved" : "already_approved";
};

const toEntry = ({
  approvedAt,
  createdAt,
  email,
  signedUp,
  status,
}: {
  approvedAt: Date | null;
  createdAt: Date;
  email: string;
  signedUp: boolean;
  status: WaitlistStatus;
}): WaitlistEntry => {
  const common = { createdAt: createdAt.toISOString(), email, signedUp };
  if (status === "pending") {
    return { ...common, status };
  }
  if (approvedAt === null) {
    throw new Error(`The waitlist has ${email} approved, but not when.`);
  }
  return { ...common, approvedAt: approvedAt.toISOString(), status };
};

const entries = async (where?: SQL) => {
  const rows = await db
    .select({
      approvedAt: waitlist.approvedAt,
      createdAt: waitlist.createdAt,
      email: waitlist.email,
      signedUp: sql<boolean>`${exists(
        db
          .select({ one: sql`1` })
          .from(user)
          .where(eq(sql`lower(${user.email})`, sql`lower(${waitlist.email})`)),
      )}`,
      status: waitlist.status,
    })
    .from(waitlist)
    .where(where)
    .orderBy(
      asc(waitlist.status),
      asc(sql`case when ${waitlist.status} = 'pending' then ${waitlist.createdAt} end`),
      desc(waitlist.approvedAt),
      // approvedAt is the app's clock, in milliseconds: two approvals can share one.
      desc(waitlist.createdAt),
    );
  return rows.map(toEntry);
};

export const listWaitlist = async (): Promise<WaitlistEntries> => ({ entries: await entries() });

const approvalEmail = (email: string): EmailMessage => ({
  label: "waitlist approval",
  subject: "You're in: create your Dataembed account",
  text: `You're off the Dataembed waitlist. Create your account with this address (${email}):

${APP_URL}/auth/register

Sign up with a password, or with GitHub if this is your GitHub account's address.`,
  to: email,
});

const letIn = async (operatorId: string, email: string): Promise<WaitlistOutcome> => {
  const kind = await approveAddress(email, operatorId);
  switch (kind) {
    case "approved": {
      return { emailDelivery: await deliverEmail(approvalEmail(email)), kind };
    }
    case "already_approved": {
      return { kind };
    }
    default: {
      throw kind satisfies never;
    }
  }
};

/** The approval stands whatever became of its email: the person can sign up without it. */
export const approveForOperator = async (
  operatorId: string,
  email: string,
): Promise<WaitlistApproved> => {
  const outcome = await letIn(operatorId, email);
  const [entry] = await entries(byAddress(email));
  if (entry?.status !== "approved") {
    throw new Error("The approved address isn't approved on the waitlist.");
  }
  return { entry, outcome };
};
