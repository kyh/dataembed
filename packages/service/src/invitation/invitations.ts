import type {
  CreateInvitationInput,
  InvitationDetail,
  InvitationStatus,
  InvitedRole,
  PendingInvitation,
  PendingInvitations,
  SentInvitation,
} from "@repo/contract/invitation/invitation-schema";
import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import { and, asc, desc, eq, gt, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbTransaction } from "@repo/db/drizzle-client";
import { invitations, members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import { APP_URL } from "../auth/app-url.ts";
import { INVITATION_EXPIRES_IN_SECONDS, invitationEmail } from "../auth/invitation-email.ts";
import { deliverEmail } from "../auth/send-email.ts";
import { badRequest, conflict, forbidden, notFound } from "../errors.ts";
import type { SignedInPerson } from "../workspace/membership.ts";
import {
  findMember,
  lockWorkspace,
  managingMember,
  membershipIdOf,
} from "../workspace/membership.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { toWorkspace } from "../workspace/workspace-dto.ts";

type StoredInvitation = Pick<typeof invitations.$inferSelect, "expiresAt" | "status">;

/** Expired is only ever read from the term, never written. */
type ClosingStatus = Exclude<InvitationStatus, "open" | "expired">;

const awaitingStatusAt = (expiresAt: Date, now: Date) =>
  (expiresAt > now ? "open" : "expired") satisfies "open" | "expired";

export const invitationStatusAt = (row: StoredInvitation, now: Date) => {
  switch (row.status) {
    case "pending": {
      return awaitingStatusAt(row.expiresAt, now);
    }

    case "accepted":
    case "declined":
    case "revoked": {
      return row.status satisfies InvitationStatus;
    }

    default: {
      const exhaustive: never = row.status;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Open or expired: the rows `invitationStatusAt` reads as either. */
export const AWAITING_ANSWER = eq(invitations.status, "pending");

/** The rows `invitationStatusAt` reads as open. */
export const openAt = (now: Date) => and(AWAITING_ANSWER, gt(invitations.expiresAt, now));

const addressedTo = (workspaceId: string, email: string) =>
  and(
    eq(invitations.workspaceId, workspaceId),
    eq(sql`lower(${invitations.email})`, email.toLowerCase()),
  );

type Closing = { ids: readonly string[] } | { email: string; workspaceId: string };

/** Closes only rows still awaiting an answer, so a closed one stays as it ended. Answers their ids. */
export const closeInvitations = async (tx: DbTransaction, which: Closing, as: ClosingStatus) => {
  if ("ids" in which && which.ids.length === 0) {
    return [];
  }

  const selected =
    "ids" in which
      ? inArray(invitations.id, [...which.ids])
      : addressedTo(which.workspaceId, which.email);

  const closed = await tx
    .update(invitations)
    .set({ status: as })
    .where(and(selected, AWAITING_ANSWER))
    .returning({ id: invitations.id });

  return closed.map(({ id }) => id);
};

const CLOSED_INVITATION = {
  accepted: "This invitation was already accepted.",
  declined: "This invitation was declined. Ask for a new one.",
  expired: "This invitation expired. Ask for a new one.",
  revoked: "This invitation was revoked. Ask for a new one.",
} satisfies Record<Exclude<InvitationStatus, "open">, string>;

/** Accepting or declining one that isn't open is a decision already taken: CONFLICT. */
export const assertOpen = (row: StoredInvitation, now: Date) => {
  const status = invitationStatusAt(row, now);

  if (status !== "open") {
    throw conflict(CLOSED_INVITATION[status]);
  }
};

const invitedRole = (role: InvitedRole | null) => role ?? "member";

type InvitationRow = typeof invitations.$inferSelect;

const invitationTermOf: (
  row: InvitationRow,
  inviterName: string,
) => SentInvitation["invitation"] = (row: InvitationRow, inviterName: string) => ({
  createdAt: row.createdAt.toISOString(),
  email: row.email,
  expiresAt: row.expiresAt.toISOString(),
  id: row.id,
  inviterName,
  role: invitedRole(row.role),
  url: invitationLink(APP_URL, row.id),
});

export const listPendingInvitations: (
  workspace: WorkspaceContext,
) => Promise<PendingInvitations> = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select({ invitation: invitations, inviterName: users.name })
    .from(invitations)
    .innerJoin(users, eq(users.id, invitations.inviterId))
    .where(and(eq(invitations.workspaceId, workspace.workspaceId), AWAITING_ANSWER))
    .orderBy(desc(invitations.createdAt), asc(invitations.id));

  const now = new Date();

  return {
    invitations: rows.map((row) => {
      const { url, ...term } = invitationTermOf(row.invitation, row.inviterName);

      return (
        awaitingStatusAt(row.invitation.expiresAt, now) === "open"
          ? { ...term, status: "open", url }
          : { ...term, status: "expired" }
      ) satisfies PendingInvitation;
    }),
  };
};

const maskEmail = (email: string) => {
  const at = email.lastIndexOf("@");
  const [first] = new Intl.Segmenter().segment(email);

  const initial = first?.segment ?? "";

  return at === -1 ? `${initial}•••` : `${initial}•••@${email.slice(at + 1)}`;
};

export const getInvitation: (
  viewer: Pick<SignedInPerson, "email" | "id">,
  invitationId: string,
) => Promise<InvitationDetail> = async (
  viewer: Pick<SignedInPerson, "email" | "id">,
  invitationId: string,
) => {
  const [row] = await db
    .select({
      email: invitations.email,
      expiresAt: invitations.expiresAt,
      id: invitations.id,
      inviterEmail: users.email,
      inviterEmailVerified: users.emailVerified,
      inviterName: users.name,
      role: invitations.role,
      status: invitations.status,
      workspaceId: invitations.workspaceId,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
    })
    .from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
    .innerJoin(users, eq(users.id, invitations.inviterId))
    .where(eq(invitations.id, invitationId))
    .limit(1);

  if (!row) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }

  const alreadyMember = (await membershipIdOf(row.workspaceId, viewer.id)) !== null;
  const forYou = row.email.toLowerCase() === viewer.email.toLowerCase();
  const status = invitationStatusAt(row, new Date());

  const inviterEmail =
    forYou && status === "open" && row.inviterEmailVerified ? row.inviterEmail : null;

  return {
    alreadyMember,
    expiresAt: row.expiresAt.toISOString(),
    forYou,
    id: row.id,
    invitedEmailHint: maskEmail(row.email),
    inviterEmail,
    inviterName: row.inviterName,
    role: invitedRole(row.role),
    status,
    workspaceName: row.workspaceName,
    workspaceSlug: alreadyMember ? row.workspaceSlug : null,
  };
};

const INVITATION_TTL_MS = INVITATION_EXPIRES_IN_SECONDS * 1000;
const MAX_OPEN_INVITATIONS = 100;
const MAX_MEMBERS = 100;

const assertRoomForMember = async (tx: DbTransaction, workspaceId: string) => {
  const count = await tx.$count(members, eq(members.workspaceId, workspaceId));

  if (count >= MAX_MEMBERS) {
    throw badRequest(`A workspace can have at most ${MAX_MEMBERS} members.`);
  }
};

const insertInvitation = async (
  tx: DbTransaction,
  values: Omit<typeof invitations.$inferInsert, "createdAt" | "id" | "status">,
  now: Date,
) => {
  const open = await tx.$count(
    invitations,
    and(eq(invitations.workspaceId, values.workspaceId), openAt(now)),
  );

  if (open >= MAX_OPEN_INVITATIONS) {
    throw badRequest(
      `A workspace can have at most ${MAX_OPEN_INVITATIONS} open invitations. Revoke one first.`,
    );
  }

  const [created] = await tx
    .insert(invitations)
    .values({ ...values, createdAt: now })
    .returning();

  return created;
};

/** An open invitation is renewed rather than duplicated, so the workspace keeps one per address. */
export const inviteMember: (
  workspace: WorkspaceContext,
  input: CreateInvitationInput,
) => Promise<SentInvitation> = async (
  workspace: WorkspaceContext,
  input: CreateInvitationInput,
) => {
  const email = input.email.toLowerCase();

  const sent = await db.transaction(async (tx) => {
    const locked = await lockWorkspace(tx, workspace.workspaceId);
    const inviter = await managingMember(tx, workspace);

    if (await findMember(tx, workspace.workspaceId, { email })) {
      throw badRequest(`${email} is already a member of this workspace.`);
    }

    await assertRoomForMember(tx, workspace.workspaceId);
    const now = new Date();

    const awaiting = await tx
      .select()
      .from(invitations)
      .where(and(addressedTo(workspace.workspaceId, email), AWAITING_ANSWER));

    const live = awaiting.find((row) => awaitingStatusAt(row.expiresAt, now) === "open");
    const lapsed = awaiting.filter((row) => row !== live).map((row) => row.id);
    await closeInvitations(tx, { ids: lapsed }, "revoked");

    const term = {
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
      inviterId: inviter.userId,
      role: input.role,
    };

    const [saved] = live
      ? await tx.update(invitations).set(term).where(eq(invitations.id, live.id)).returning()
      : [await insertInvitation(tx, { ...term, email, workspaceId: workspace.workspaceId }, now)];

    const [person] = await tx
      .select({ email: users.email, emailVerified: users.emailVerified, name: users.name })
      .from(users)
      .where(eq(users.id, inviter.userId));

    if (!saved || !person) {
      throw new Error("The invitation could not be saved.");
    }

    return { invitation: saved, inviter: person, workspaceName: locked.name };
  });

  const emailDelivery = await deliverEmail(
    invitationEmail(
      {
        email,
        id: sent.invitation.id,
        inviterEmail: sent.inviter.email,
        inviterEmailVerified: sent.inviter.emailVerified,
        inviterName: sent.inviter.name,
        role: input.role,
        workspaceName: sent.workspaceName,
      },
      APP_URL,
    ),
  );

  return { emailDelivery, invitation: invitationTermOf(sent.invitation, sent.inviter.name) };
};

export const revokeInvitation = async (workspace: WorkspaceContext, email: string) => {
  const revoked = await db.transaction(async (tx) => {
    await lockWorkspace(tx, workspace.workspaceId);
    await managingMember(tx, workspace);

    return await closeInvitations(tx, { email, workspaceId: workspace.workspaceId }, "revoked");
  });

  if (revoked.length === 0) {
    throw notFound(`No invitation to ${email} is waiting for an answer.`);
  }

  return { revoked: true } satisfies { revoked: true };
};

const openInvitationFor = async (
  tx: DbTransaction,
  person: SignedInPerson,
  invitationId: string,
) => {
  const [found] = await tx
    .select({ workspaceId: invitations.workspaceId })
    .from(invitations)
    .where(eq(invitations.id, invitationId));

  if (!found) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }

  const workspace = await lockWorkspace(tx, found.workspaceId);
  const [row] = await tx.select().from(invitations).where(eq(invitations.id, invitationId));

  if (!row) {
    throw notFound("This invitation doesn't exist. Ask for a new link.");
  }

  if (row.email.toLowerCase() !== person.email.toLowerCase()) {
    throw forbidden(
      "This invitation was sent to another address. Sign in with that account to answer it.",
    );
  }

  assertOpen(row, new Date());

  return { invitation: row, workspace };
};

export const acceptInvitation = async (person: SignedInPerson, invitationId: string) =>
  await db.transaction(async (tx) => {
    const { invitation: accepted, workspace } = await openInvitationFor(tx, person, invitationId);
    const { workspaceId } = accepted;

    if (await findMember(tx, workspaceId, { userId: person.id })) {
      throw badRequest("You're already a member of this workspace.");
    }

    await assertRoomForMember(tx, workspaceId);
    const role = invitedRole(accepted.role);
    await tx.insert(members).values({
      createdAt: new Date(),
      role,
      userId: person.id,
      workspaceId,
    });
    await closeInvitations(tx, { ids: [accepted.id] }, "accepted");
    await closeInvitations(tx, { email: accepted.email, workspaceId }, "revoked");

    return { workspace: toWorkspace(workspace, role) };
  });

export const declineInvitation = async (person: SignedInPerson, invitationId: string) => {
  await db.transaction(async (tx) => {
    const { invitation: declined } = await openInvitationFor(tx, person, invitationId);
    await closeInvitations(tx, { ids: [declined.id] }, "declined");
  });

  return { declined: true } satisfies { declined: true };
};
