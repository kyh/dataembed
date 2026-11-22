import { createHmac, timingSafeEqual } from "node:crypto";

import type { ConfigActivityBody } from "@repo/contract/activity/activity-schema";
import { hasLiveColumn, isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { mergeReferenceLabels } from "@repo/contract/record/record-schema";
import type { ViewConfig } from "@repo/contract/view/view-schema";
import type { PublishViewLinkInput, ViewLink } from "@repo/contract/view-link/view-link-schema";
import { viewLinkPath } from "@repo/contract/view-link/view-link-schema";
import { and, desc, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject, view, viewLink } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";

import type { NewActivity } from "../activity/activity-log";
import { insertActivity } from "../activity/activity-log";
import { APP_URL } from "../auth/app-url";
import type { DbExecutor } from "../crm/db-executor";
import type { AttributeRow } from "../crm/dto";
import { conflict, notFound } from "../crm/errors";
import { requireObjectRow } from "../crm/metadata";
import { deriveSecret } from "../crypto/derive-secret";
import { RATE_LIMITS, countClientRequest } from "../rate-limit";
import { listRecords } from "../record/records";
import { everyonesViewConfig, resolveViewRow } from "../view/views";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { sessionWorkspace } from "../workspace/workspace-context";

type LinkRow = typeof viewLink.$inferSelect;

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

const publishersOf = async (organizationId: string, userIds: readonly string[]) => {
  const rows =
    userIds.length === 0
      ? []
      : await db
          .select({ id: user.id, name: user.name, role: member.role })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .where(
            and(eq(member.organizationId, organizationId), inArray(member.userId, [...userIds])),
          );

  return new Map(
    rows.map((row) => [row.id, { name: row.name, role: row.role } satisfies Publisher]),
  );
};

type Standing = { kind: "dead" } | { kind: "expired" } | { kind: "live" } | { kind: "revoked" };

const standingOf = (row: LinkRow, publisher: Publisher | undefined, now: Date) => {
  if (row.revokedAt !== null) {
    return { kind: "revoked" } satisfies Standing;
  }

  if (publisher === undefined || !PUBLISHERS.has(publisher.role)) {
    return { kind: "dead" } satisfies Standing;
  }

  return row.expiresAt !== null && row.expiresAt <= now
    ? ({ kind: "expired" } satisfies Standing)
    : ({ kind: "live" } satisfies Standing);
};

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
  const fields = {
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
        ...fields,
        revokedAt: (row.revokedAt ?? now).toISOString(),
        status: "revoked",
      } satisfies ViewLink;
    }

    case "dead": {
      return { ...fields, reason: "publisher_left", status: "dead" } satisfies ViewLink;
    }

    case "expired": {
      return {
        ...fields,
        expiresAt: (row.expiresAt ?? now).toISOString(),
        status: "expired",
      } satisfies ViewLink;
    }

    case "live": {
      return {
        ...fields,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        status: "active",
      } satisfies ViewLink;
    }

    default: {
      throw standing satisfies never;
    }
  }
};

const linksWhere = async (organizationId: string, where: ReturnType<typeof and>) => {
  const rows = await db
    .select({ link: viewLink, objectId: view.objectId, viewName: view.name })
    .from(viewLink)
    .innerJoin(
      view,
      and(eq(view.organizationId, viewLink.organizationId), eq(view.id, viewLink.viewId)),
    )
    .where(and(eq(viewLink.organizationId, organizationId), where))
    .orderBy(desc(viewLink.createdAt));

  const publishers = await publishersOf(
    organizationId,
    rows.flatMap(({ link }) => (link.createdBy === null ? [] : [link.createdBy])),
  );

  const now = new Date();

  return rows.map(({ link, objectId, viewName }) =>
    toViewLink(link, { objectId, viewName }, publishers.get(link.createdBy ?? ""), now),
  );
};

export const listViewLinks = async (
  workspace: WorkspaceContext,
  input: { object?: string; view?: string },
) => {
  const object =
    input.object === undefined
      ? null
      : await requireObjectRow(db, workspace.organizationId, input.object);

  const links = await linksWhere(
    workspace.organizationId,
    and(
      object === null ? undefined : eq(view.objectId, object.id),
      input.view === undefined ? undefined : eq(viewLink.viewId, input.view),
    ),
  );

  return { links };
};

const requireLink = async (organizationId: string, id: string) => {
  const [link] = await linksWhere(organizationId, eq(viewLink.id, id));

  if (!link) {
    throw notFound("No such view link in this workspace.");
  }

  return link;
};

const logLinkActivity = (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  objectId: string,
  body: NewActivity<ConfigActivityBody>["body"],
  revertsId?: string,
) => insertActivity(tx, workspace, [{ body, objectId, recordId: null, revertsId }]);

/** A person confirms it, an agent's call waits for an admin: the access meta says irreversible. */
export const publishViewLink = async (workspace: WorkspaceContext, input: PublishViewLinkInput) => {
  const { object, row: viewRow } = await resolveViewRow(workspace, input);

  const passwordHash = input.password === undefined ? null : await hashPassword(input.password);

  const expiresAt =
    input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * DAY_MS);

  const { activityIds, id } = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(viewLink)
      .values({
        applyFilters: input.applyFilters,
        createdBy: workspace.userId,
        description:
          input.description === undefined || input.description === "" ? null : input.description,
        expiresAt,
        name: input.name,
        organizationId: workspace.organizationId,
        passwordHash,
        rowLimit: input.rowLimit,
        viewId: viewRow.id,
      })
      .returning({ id: viewLink.id });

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

  return { activityIds, link: await requireLink(workspace.organizationId, id) };
};

/** Already closed: answered as it is, logging nothing. */
export const revokeViewLink = async (workspace: WorkspaceContext, input: { link: string }) => {
  const link = await requireLink(workspace.organizationId, input.link);

  if (link.status === "revoked") {
    return { activityIds: [], link };
  }

  const activityIds = await db.transaction(async (tx) => {
    const closed = await tx
      .update(viewLink)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(viewLink.organizationId, workspace.organizationId),
          eq(viewLink.id, link.id),
          isNull(viewLink.revokedAt),
        ),
      )
      .returning({ id: viewLink.id });

    return closed.length === 0
      ? []
      : await logLinkActivity(tx, workspace, link.objectId, {
          kind: "view_unpublished",
          linkId: link.id,
          name: link.name,
          viewId: link.viewId,
        });
  });

  return { activityIds, link: await requireLink(workspace.organizationId, link.id) };
};

/** Opens the link again, as it was: refused once it was deleted with its view. */
export const undoViewUnpublish = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  body: Extract<ConfigActivityBody, { kind: "view_unpublished" }>,
) => {
  const reopened = await tx
    .update(viewLink)
    .set({ revokedAt: null })
    .where(
      and(
        eq(viewLink.organizationId, workspace.organizationId),
        eq(viewLink.id, body.linkId),
        sql`${viewLink.revokedAt} is not null`,
      ),
    )
    .returning({ id: viewLink.id });

  if (reopened.length === 0) {
    throw conflict("That link is gone, or open already.");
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
    .select({ link: viewLink, objectId: view.objectId })
    .from(viewLink)
    .innerJoin(
      view,
      and(eq(view.organizationId, viewLink.organizationId), eq(view.id, viewLink.viewId)),
    )
    .where(eq(viewLink.id, id));

  if (!found || found.link.createdBy === null) {
    return null;
  }

  const publishers = await publishersOf(found.link.organizationId, [found.link.createdBy]);
  const publisher = publishers.get(found.link.createdBy);

  return standingOf(found.link, publisher, new Date()).kind === "live" && publisher
    ? { ...found, publisher, publisherId: found.link.createdBy }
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

const shownColumns = (config: ViewConfig, attributes: readonly AttributeRow[]) => {
  const visible = attributes.filter((row) => isVisibleAttribute(row) && hasLiveColumn(row));
  const byId = new Map(visible.map((row) => [row.id, row]));
  const listed = new Set(config.columns.map((column) => column.attributeId));

  return [
    ...config.columns.flatMap((column) => {
      const row = byId.get(column.attributeId);

      return row && !column.hidden ? [row] : [];
    }),
    ...visible.filter((row) => !listed.has(row.id)).toSorted((a, b) => a.position - b.position),
  ];
};

interface SharedField {
  id: string;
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
  query: { attributeIds: string[]; config: ViewConfig; filtered: boolean; object: string },
  cap: number,
) => {
  const pages: { referenceLabels: ReferenceLabels; rows: RecordRow[] }[] = [];
  let cursor: string | undefined;
  let count = 0;
  let more = true;

  while (more && count < cap) {
    const page = await listRecords(workspace, {
      attributeIds: query.attributeIds,
      cursor,
      filter: query.filtered ? query.config.filter : undefined,
      limit: Math.min(PAGE, cap - count),
      object: query.object,
      sorts: query.config.sorts,
    });

    pages.push(page);
    count += page.rows.length;
    cursor = page.nextCursor ?? undefined;
    more = page.nextCursor !== null;
  }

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
  if (!(await countClientRequest(RATE_LIMITS.viewLinkVisit, visit.client))) {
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
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, link.organizationId), eq(crmObject.id, live.objectId)));

  if (!object) {
    return { kind: "gone" } satisfies SharedView;
  }

  const attributes = await db
    .select()
    .from(attribute)
    .where(
      and(eq(attribute.organizationId, link.organizationId), eq(attribute.objectId, object.id)),
    );

  const config = await everyonesViewConfig(link.organizationId, link.viewId, attributes);
  const columns = shownColumns(config, attributes);

  const reader = {
    ...sessionWorkspace(
      { id: live.publisherId, name: live.publisher.name },
      link.organizationId,
      live.publisher.role === "owner" ? "owner" : "admin",
    ),
    scope: "read",
  } satisfies WorkspaceContext;

  const { pages, truncated } = await rowsUpTo(
    reader,
    {
      attributeIds: columns.map((row) => row.id),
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
      label: row.label,
      targetObjectId: row.config.reference?.targetObjectId ?? null,
      type: row.type,
    })),
    kind: "open",
    name: link.name,
    referenceLabels: mergeReferenceLabels(pages),
    rows: pages.flatMap((page) => page.rows.map((row) => row.values)),
    truncated,
  } satisfies SharedView;
};
