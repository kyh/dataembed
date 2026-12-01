import type {
  WaitlistApproved,
  WaitlistEntry,
  WaitlistOutcome,
} from "@repo/contract/waitlist/waitlist-schema";
import type { SQL } from "@repo/db";
import { and, asc, desc, eq, exists, isNotNull, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { APP_URL } from "../auth/app-url.ts";
import type { EmailMessage } from "../auth/send-email.ts";
import { deliverEmail } from "../auth/send-email.ts";

const byAddress = (email: string) => eq(sql`lower(${waitlist.email})`, email.toLowerCase());

export const isApprovedAddress = async (email: string) => {
  const [row] = await db
    .select({ id: waitlist.id })
    .from(waitlist)
    .where(and(byAddress(email), isNotNull(waitlist.approvedAt)))
    .limit(1);

  return row !== undefined;
};

export const joinWaitlist = async (email: string) => {
  await db.insert(waitlist).values({ email: email.toLowerCase() }).onConflictDoNothing();
};

/** Whether this let it in, or found it let in already. `approvedByUserId` null: the dev seed. */
export const approveAddress = async (email: string, approvedByUserId: string | null) => {
  const approval = {
    approvedAt: new Date(),
    approvedByUserId,
  } satisfies Partial<typeof waitlist.$inferInsert>;

  const added = await db
    .insert(waitlist)
    .values({ ...approval, email: email.toLowerCase() })
    .onConflictDoNothing()
    .returning({ id: waitlist.id });

  if (added.length > 0) {
    return "approved" satisfies WaitlistOutcome["kind"];
  }

  const approved = await db
    .update(waitlist)
    .set(approval)
    .where(and(byAddress(email), isNull(waitlist.approvedAt)))
    .returning({ id: waitlist.id });

  return (approved.length > 0 ? "approved" : "already_approved") satisfies WaitlistOutcome["kind"];
};

const toEntry = ({
  approvedAt,
  createdAt,
  email,
  signedUp,
}: {
  approvedAt: Date | null;
  createdAt: Date;
  email: string;
  signedUp: boolean;
}) => {
  const common = { createdAt: createdAt.toISOString(), email, signedUp };

  return (
    approvedAt === null
      ? { ...common, status: "pending" }
      : { ...common, approvedAt: approvedAt.toISOString(), status: "approved" }
  ) satisfies WaitlistEntry;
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
          .from(users)
          .where(eq(sql`lower(${users.email})`, sql`lower(${waitlist.email})`)),
      )}`,
    })
    .from(waitlist)
    .where(where)
    .orderBy(
      asc(sql`${waitlist.approvedAt} is not null`),
      asc(sql`case when ${waitlist.approvedAt} is null then ${waitlist.createdAt} end`),
      desc(waitlist.approvedAt),
      desc(waitlist.createdAt),
    );

  return rows.map(toEntry);
};

export const listWaitlist = async () => ({ entries: await entries() });

const approvalEmail = (email: string) =>
  ({
    label: "waitlist approval",
    subject: "You're in: create your Dataembed account",
    text: `You're off the Dataembed waitlist. Create your account with this address (${email}):

${APP_URL}/auth/register

Sign up with a password, or with GitHub if this is your GitHub account's address.`,
    to: email,
  }) satisfies EmailMessage;

const letIn: (operatorId: string, email: string) => Promise<WaitlistOutcome> = async (
  operatorId: string,
  email: string,
) => {
  const kind = await approveAddress(email, operatorId);

  switch (kind) {
    case "approved": {
      return { emailDelivery: await deliverEmail(approvalEmail(email)), kind };
    }

    case "already_approved": {
      return { kind };
    }

    default: {
      const exhaustive: never = kind;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** The approval stands whatever became of its email: the person can sign up without it. */
export const approveForOperator: (
  operatorId: string,
  email: string,
) => Promise<WaitlistApproved> = async (operatorId: string, email: string) => {
  const outcome = await letIn(operatorId, email);
  const [entry] = await entries(byAddress(email));

  if (entry?.status !== "approved") {
    throw new Error("The approved address isn't approved on the waitlist.");
  }

  return { entry, outcome };
};
