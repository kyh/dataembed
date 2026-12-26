import { createHmac, timingSafeEqual } from "node:crypto";

import type { ConfigActivityBody } from "@repo/contract/activity/activity-schema";
import { hasLiveColumn, isIdentifier, isVisibleField } from "@repo/contract/field/field-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import type { DataRecord, ReferenceLabels } from "@repo/contract/record/record-schema";
import { mergeReferenceLabels } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { PublishViewLinkInput, ViewLink } from "@repo/contract/view-link/view-link-schema";
import { viewLinkPath } from "@repo/contract/view-link/view-link-schema";
import type { ViewConfig } from "@repo/contract/view/view-schema";
import { and, desc, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { fields, objects, viewLinks, views } from "@repo/db/drizzle-schema";
import { members, users } from "@repo/db/drizzle-schema-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";

import type { NewActivity } from "../activity/activity-log.ts";
import { insertActivity } from "../activity/activity-log.ts";
import { APP_URL } from "../auth/app-url.ts";
import { deriveSecret } from "../crypto/derive-secret.ts";
import { conflict, notFound } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { requireObjectRow } from "../object/metadata.ts";
import { countRateLimit, RATE_LIMITS } from "../rate-limit.ts";
import { listRecords } from "../record/record-reads.ts";
import { everyonesViewConfig, resolveViewRow } from "../view/views.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { VIEW_LINK_OPEN } from "./open-view-links.ts";

type LinkRow = typeof viewLinks.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
const ID_BYTES = 16;
const SIGNATURE_BYTES = 18;
const ID_TEXT = Math.ceil((ID_BYTES * 4) / 3);
const PAGE = 200;
const PUBLISHERS = new Set(["admin", "owner"]);

const signingKey = () => deriveSecret("view-link");

const signature = (subject: string) =>
  createHmac("sha256", signingKey()).update(subject).digest().subarray(0, SIGNATURE_BYTES);

/** The id and a signature of it: unguessable without the server's key, and never stored. */
export const viewLinkToken = (id: string) => {
  const bytes = Buffer.from(id.replaceAll("-", ""), "hex");

  return `${bytes.toString("base64url")}${signature(id).toString("base64url")}`;
};

const UUID_PARTS = [8, 4, 4, 4, 12];

const uuidOf = (bytes: Buffer) => {
  const hex = bytes.toString("hex");
  let at = 0;

  return UUID_PARTS.map((length) => {
    const part = hex.slice(at, at + length);
    at += length;

    return part;
  }).join("-");
};

/** The link's id, or null for a token the server didn't sign. */
export const viewLinkIdOf = (token: string) => {
  const idBytes = Buffer.from(token.slice(0, ID_TEXT), "base64url");
  const given = Buffer.from(token.slice(ID_TEXT), "base64url");

  if (idBytes.length !== ID_BYTES || given.length !== SIGNATURE_BYTES) {
    return null;
  }

  const id = uuidOf(idBytes);

  return timingSafeEqual(given, signature(id)) ? id : null;
};

const proofOf = (row: Pick<LinkRow, "id" | "passwordHash">) =>
  signature(`unlock:${row.id}:${row.passwordHash ?? ""}`).toString("base64url");

const sameText = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length && timingSafeEqual(left, right);
};

export const viewLinkCookieName = (token: string) => `de_link_${token.slice(0, ID_TEXT)}`;

const PROOF_SECONDS = 86_400;

/**
 * The `Set-Cookie` that keeps a link unlocked in one browser for a day: for its page alone, out of
 * the page's scripts' reach, and sent on a link followed from another site.
 */
export const viewLinkCookie = (token: string, proof: string) =>
  [
    `${viewLinkCookieName(token)}=${proof}`,
    `Path=${viewLinkPath(token)}`,
    `Max-Age=${PROOF_SECONDS}`,
    "HttpOnly",
    "SameSite=Lax",
    new URL(APP_URL).protocol === "https:" ? "Secure" : null,
  ]
    .filter((part) => part !== null)
    .join("; ");

interface Publisher {
  name: string;
  role: string;
}

const publishersOf = async (
  executor: DbExecutor,
  workspaceId: string,
  userIds: readonly string[],
) => {
  const rows =
    userIds.length === 0
      ? []
      : await executor
          .select({ id: users.id, name: users.name, role: members.role })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(and(eq(members.workspaceId, workspaceId), inArray(members.userId, [...userIds])));

  return new Map(
    rows.map((row) => [row.id, { name: row.name, role: row.role } satisfies Publisher]),
  );
};

type Standing =
  | { kind: "active"; until: Date | null }
  | { kind: "dead" }
  | { at: Date; kind: "expired" }
  | { at: Date; kind: "revoked" };

const standingOf = (row: LinkRow, publisher: Publisher | undefined, now: Date) => {
  if (row.revokedAt !== null) {
    return { at: row.revokedAt, kind: "revoked" } satisfies Standing;
  }

  if (publisher === undefined || !PUBLISHERS.has(publisher.role)) {
    return { kind: "dead" } satisfies Standing;
  }

  if (row.expiresAt !== null && row.expiresAt <= now) {
    return { at: row.expiresAt, kind: "expired" } satisfies Standing;
  }

  return { kind: "active", until: row.expiresAt } satisfies Standing;
};

const REOPEN_REFUSALS = {
  dead: "Its publisher is no longer an admin, so it stays closed.",
  expired: "That link expired since: publish the view again.",
} satisfies Record<Exclude<Standing["kind"], "active" | "revoked">, string>;

interface LinkNames {
  objectId: string;
  viewName: string;
}

const toViewLink = (
  row: LinkRow,
  names: LinkNames,
  publisher: Publisher | undefined,
  now: Date,
) => {
  const shared = {
    applyFilters: row.applyFilters,
    createdAt: row.createdAt.toISOString(),
    createdByName: publisher?.name ?? null,
    description: row.description,
    hasPassword: row.passwordHash !== null,
    id: row.id,
    name: row.name,
    objectId: names.objectId,
    rowLimit: row.rowLimit,
    url: `${APP_URL}${viewLinkPath(viewLinkToken(row.id))}`,
    viewId: row.viewId,
    viewName: names.viewName,
  };

  const standing = standingOf(row, publisher, now);

  switch (standing.kind) {
    case "revoked": {
      return {
        ...shared,
        revokedAt: standing.at.toISOString(),
        status: "revoked",
      } satisfies ViewLink;
    }

    case "dead": {
      return { ...shared, reason: "publisher_left", status: "dead" } satisfies ViewLink;
    }

    case "expired": {
      return {
        ...shared,
        expiresAt: standing.at.toISOString(),
        status: "expired",
      } satisfies ViewLink;
    }

    case "active": {
      return {
        ...shared,
        expiresAt: standing.until?.toISOString() ?? null,
        status: "active",
      } satisfies ViewLink;
    }

    default: {
      const exhaustive: never = standing;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const linksWhere = async (workspaceId: string, where: ReturnType<typeof and>) => {
  const rows = await db
    .select({ link: viewLinks, objectId: views.objectId, viewName: views.name })
    .from(viewLinks)
    .innerJoin(
      views,
      and(eq(views.workspaceId, viewLinks.workspaceId), eq(views.id, viewLinks.viewId)),
    )
    .where(and(eq(viewLinks.workspaceId, workspaceId), where))
    .orderBy(desc(viewLinks.createdAt));

  const publishers = await publishersOf(
    db,
    workspaceId,
    rows.flatMap(({ link }) => (link.createdByUserId === null ? [] : [link.createdByUserId])),
  );

  const now = new Date();

  return rows.map(({ link, objectId, viewName }) =>
    toViewLink(link, { objectId, viewName }, publishers.get(link.createdByUserId ?? ""), now),
  );
};

export const listViewLinks = async (
  workspace: WorkspaceContext,
  input: { object?: string; view?: string },
) => {
  const object =
    input.object === undefined
      ? null
      : await requireObjectRow(db, workspace.workspaceId, input.object);

  const links = await linksWhere(
    workspace.workspaceId,
    and(
      object === null ? undefined : eq(views.objectId, object.id),
      input.view === undefined ? undefined : eq(viewLinks.viewId, input.view),
    ),
  );

  return { links };
};

const requireLink = async (workspaceId: string, id: string) => {
  const [link] = await linksWhere(workspaceId, eq(viewLinks.id, id));

  if (!link) {
    throw notFound("No such view link in this workspace.");
  }

  return link;
};

const logLinkActivity = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  objectId: string,
  body: NewActivity<ConfigActivityBody>["body"],
  revertsActivityId?: string,
) => await insertActivity(tx, workspace, [{ body, objectId, recordId: null, revertsActivityId }]);

/** A person confirms it, an agent's call waits for an admin: the access meta says irreversible. */
export const publishViewLink = async (workspace: WorkspaceContext, input: PublishViewLinkInput) => {
  const { object, row: viewRow } = await resolveViewRow(workspace, input);

  const passwordHash = input.password === undefined ? null : await hashPassword(input.password);

  const expiresAt =
    input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * DAY_MS);

  const { activityIds, id } = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(viewLinks)
      .values({
        applyFilters: input.applyFilters,
        createdByUserId: workspace.userId,
        description:
          input.description === undefined || input.description === "" ? null : input.description,
        expiresAt,
        name: input.name,
        workspaceId: workspace.workspaceId,
        passwordHash,
        rowLimit: input.rowLimit,
        viewId: viewRow.id,
      })
      .returning({ id: viewLinks.id });

    if (!inserted) {
      throw new Error("The view link wasn't saved.");
    }

    const logged = await logLinkActivity(tx, workspace, object.id, {
      kind: "view_published",
      linkId: inserted.id,
      name: input.name,
      viewId: viewRow.id,
    });

    return { activityIds: logged, id: inserted.id };
  });

  return { activityIds, link: await requireLink(workspace.workspaceId, id) };
};

/** Already closed, expired included whoever published it: answered as it is, logging nothing. */
export const revokeViewLink = async (
  workspace: WorkspaceContext,
  input: { viewLinkId: string },
) => {
  const link = await requireLink(workspace.workspaceId, input.viewLinkId);

  if (link.status === "revoked" || link.status === "expired") {
    return { activityIds: [], link };
  }

  const activityIds = await db.transaction(async (tx) => {
    const closed = await tx
      .update(viewLinks)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(viewLinks.workspaceId, workspace.workspaceId),
          eq(viewLinks.id, link.id),
          VIEW_LINK_OPEN,
        ),
      )
      .returning({ id: viewLinks.id });

    return closed.length === 0
      ? []
      : await logLinkActivity(tx, workspace, link.objectId, {
          kind: "view_unpublished",
          linkId: link.id,
          name: link.name,
          viewId: link.viewId,
        });
  });

  return { activityIds, link: await requireLink(workspace.workspaceId, link.id) };
};

/**
 * Opens the link again, as it was: refused once it was deleted with its view, or when it would
 * reopen closed (expired, or its publisher no longer an admin).
 */
export const undoViewUnpublish = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  body: Extract<ConfigActivityBody, { kind: "view_unpublished" }>,
) => {
  const [view] = await tx
    .select({ id: views.id })
    .from(views)
    .where(and(eq(views.workspaceId, workspace.workspaceId), eq(views.id, body.viewId)))
    .for("key share");

  if (!view) {
    throw conflict("That link is gone, or open already.");
  }

  const [reopened] = await tx
    .update(viewLinks)
    .set({ revokedAt: null })
    .where(
      and(
        eq(viewLinks.workspaceId, workspace.workspaceId),
        eq(viewLinks.id, body.linkId),
        sql`${viewLinks.revokedAt} is not null`,
      ),
    )
    .returning();

  if (!reopened) {
    throw conflict("That link is gone, or open already.");
  }

  const publisherId = reopened.createdByUserId;

  const publishers = await publishersOf(
    tx,
    workspace.workspaceId,
    publisherId === null ? [] : [publisherId],
  );

  const standing = standingOf(
    reopened,
    publisherId === null ? undefined : publishers.get(publisherId),
    new Date(),
  );

  if (standing.kind === "dead" || standing.kind === "expired") {
    throw conflict(REOPEN_REFUSALS[standing.kind]);
  }

  return await logLinkActivity(
    tx,
    workspace,
    objectId,
    { kind: "view_published", linkId: body.linkId, name: body.name, viewId: body.viewId },
    entryId,
  );
};

const liveLinkOf = async (token: string) => {
  const id = viewLinkIdOf(token);

  if (id === null) {
    return null;
  }

  const [found] = await db
    .select({ link: viewLinks, objectId: views.objectId })
    .from(viewLinks)
    .innerJoin(
      views,
      and(eq(views.workspaceId, viewLinks.workspaceId), eq(views.id, viewLinks.viewId)),
    )
    .where(eq(viewLinks.id, id));

  if (!found || found.link.createdByUserId === null) {
    return null;
  }

  const publishers = await publishersOf(db, found.link.workspaceId, [found.link.createdByUserId]);
  const publisher = publishers.get(found.link.createdByUserId);

  return standingOf(found.link, publisher, new Date()).kind === "active" && publisher
    ? { ...found, publisher, publisherId: found.link.createdByUserId }
    : null;
};

/** Answers a proof the page keeps in a cookie, or null for a wrong password or a closed link. */
export const unlockViewLink = async (input: { password: string; token: string }) => {
  const live = await liveLinkOf(input.token);
  const hash = live?.link.passwordHash ?? null;

  if (live === null || hash === null) {
    return null;
  }

  return (await verifyPassword({ hash, password: input.password })) ? proofOf(live.link) : null;
};

const shownColumns = (config: ViewConfig, fieldRows: readonly FieldRow[]) => {
  const visible = fieldRows.filter((row) => isVisibleField(row) && hasLiveColumn(row));
  const byId = new Map(visible.map((row) => [row.id, row]));
  const listed = new Set(config.columns.map((column) => column.field));

  return [
    ...config.columns.flatMap((column) => {
      const row = byId.get(column.field);

      return row && !column.hidden ? [row] : [];
    }),
    ...visible.filter((row) => !listed.has(row.id)).toSorted((a, b) => a.position - b.position),
  ];
};

interface SharedField {
  id: string;
  /** Its number names a record, so it reads whole, with no separators. */
  identifier: boolean;
  label: string;
  type: string;
  targetObjectId: string | null;
}

/** What a public page shows: values only, by field id, never a record's id or the workspace's. */
export type SharedView =
  | { kind: "gone" }
  | { kind: "limited" }
  | { kind: "locked"; name: string }
  | {
      description: string | null;
      fields: SharedField[];
      kind: "open";
      name: string;
      referenceLabels: ReferenceLabels;
      rows: Record<string, JsonValue>[];
      truncated: boolean;
    };

const rowsUpTo = async (
  workspace: WorkspaceContext,
  query: { fieldIds: string[]; config: ViewConfig; filtered: boolean; object: string },
  cap: number,
) => {
  const pages: { records: DataRecord[]; referenceLabels: ReferenceLabels }[] = [];
  let count = 0;

  const readFrom: (cursor: string | undefined) => Promise<boolean> = async (cursor) => {
    const page = await listRecords(workspace, {
      fields: query.fieldIds,
      cursor,
      filter: query.filtered ? query.config.filter : undefined,
      limit: Math.min(PAGE, cap - count),
      object: query.object,
      sorts: query.config.sorts,
    });

    pages.push(page);
    count += page.records.length;

    if (page.nextCursor === null) {
      return false;
    }

    return count < cap ? await readFrom(page.nextCursor) : true;
  };

  const more = cap > 0 ? await readFrom(undefined) : true;

  return { pages, truncated: more };
};

/**
 * Reads the link's view at request time, as its publisher with the read scope: their standing
 * ends the link, and their role's reach is its reach. Our database keeps none of the rows.
 */
export const readViewLink = async (visit: {
  client: string;
  proof: string | null;
  token: string;
}) => {
  if (!(await countRateLimit(RATE_LIMITS.viewLinkVisit, { address: visit.client }))) {
    return { kind: "limited" } satisfies SharedView;
  }

  const live = await liveLinkOf(visit.token);

  if (live === null) {
    return { kind: "gone" } satisfies SharedView;
  }

  const { link } = live;

  const { proof } = visit;

  if (link.passwordHash !== null && (proof === null || !sameText(proof, proofOf(link)))) {
    return { kind: "locked", name: link.name } satisfies SharedView;
  }

  const [object] = await db
    .select({ id: objects.id, keyColumns: objects.keyColumns })
    .from(objects)
    .where(and(eq(objects.workspaceId, link.workspaceId), eq(objects.id, live.objectId)));

  if (!object) {
    return { kind: "gone" } satisfies SharedView;
  }

  const fieldRows = await db
    .select()
    .from(fields)
    .where(and(eq(fields.workspaceId, link.workspaceId), eq(fields.objectId, object.id)));

  const config = await everyonesViewConfig(link.workspaceId, link.viewId, fieldRows);
  const columns = shownColumns(config, fieldRows);

  const reader = {
    ...sessionWorkspace(
      { id: live.publisherId, name: live.publisher.name },
      link.workspaceId,
      live.publisher.role === "owner" ? "owner" : "admin",
    ),
    scope: "read",
  } satisfies WorkspaceContext;

  const { pages, truncated } = await rowsUpTo(
    reader,
    {
      fieldIds: columns.map((row) => row.id),
      config,
      filtered: link.applyFilters,
      object: object.id,
    },
    link.rowLimit,
  );

  return {
    description: link.description,
    fields: columns.map((row) => ({
      id: row.id,
      identifier: isIdentifier({
        isPrimaryKey: isKeyColumn(object, row.sourceColumn),
        sourceColumn: row.sourceColumn,
      }),
      label: row.label,
      targetObjectId: row.config.reference?.targetObjectId ?? null,
      type: row.type,
    })),
    kind: "open",
    name: link.name,
    referenceLabels: mergeReferenceLabels(pages),
    rows: pages.flatMap((page) => page.records.map((record) => record.values)),
    truncated,
  } satisfies SharedView;
};
