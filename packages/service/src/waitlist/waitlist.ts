/**
 * The waitlist: anyone may put an address on it, and the deployment's operators let addresses in
 * (`auth/sign-up-gate.ts` lets an approved address sign up). Addresses are stored lower-cased, one
 * row per address.
 */
import type {
  WaitlistEntries,
  WaitlistEntry,
  WaitlistStatus,
} from "@repo/contract/waitlist/waitlist-schema";
import type { SQL } from "@repo/db";
import { and, asc, desc, eq, exists, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { waitlist } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import { APP_URL } from "../auth/app-url";
import { sendEmail } from "../auth/send-email";
import { env } from "../env";

const byAddress = (email: string) => eq(sql`lower(${waitlist.email})`, email.toLowerCase());

/** Puts `email` on the waitlist; nothing changes when it is there already. */
export const joinWaitlist = async (email: string) => {
  await db.insert(waitlist).values({ email: email.toLowerCase() }).onConflictDoNothing();
};

/**
 * Lets `email` in, adding it to the waitlist when it isn't there: whether this let it in, rather
 * than finding it let in already. `approvedBy` is the operator, or null for the dev seed.
 */
export const approveAddress = async (email: string, approvedBy: string | null) => {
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
    return true;
  }
  const approved = await db
    .update(waitlist)
    .set(approval)
    .where(and(byAddress(email), eq(waitlist.status, "pending")))
    .returning({ id: waitlist.id });
  return approved.length > 0;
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

/**
 * The waitlist's entries `where` picks: those waiting, oldest first, then those let in, latest
 * first.
 */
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

export const APPROVAL_EMAIL_SUBJECT = "You're in: create your Dataembed account";

const approvalEmailText = (email: string, registerUrl: string) =>
  `You're off the Dataembed waitlist. Create your account with this address (${email}):

${registerUrl}

Sign up with a password, or with GitHub if this is your GitHub account's address.`;

/**
 * Emails `email` that it was let in. It never fails the approval, which stands either way (the
 * person can sign up without the email); with no email key in production nothing is sent.
 */
const sendApprovalEmail = async (email: string) => {
  if (!env.RESEND_API_KEY && process.env.NODE_ENV === "production") {
    console.warn("[waitlist] approval email not sent (RESEND_API_KEY is unset)");
    return;
  }
  try {
    await sendEmail({
      subject: APPROVAL_EMAIL_SUBJECT,
      text: approvalEmailText(email, `${APP_URL}/auth/register`),
      to: email,
    });
  } catch (error) {
    console.error("[waitlist] sending an approval email failed; the approval stands", error);
  }
};

/** An operator lets `email` in; the first time, it is emailed a link to sign up. */
export const approveForOperator = async (operatorId: string, email: string) => {
  if (await approveAddress(email, operatorId)) {
    await sendApprovalEmail(email);
  }
  const [entry] = await entries(byAddress(email));
  if (!entry) {
    throw new Error("The approved address isn't on the waitlist.");
  }
  return { entry };
};
