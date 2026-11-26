import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type {
  createMcpServerInput,
  McpServer,
  updateMcpServerInput,
} from "@repo/contract/mcp-server/mcp-server-schema";
import { MAX_MCP_SERVERS } from "@repo/contract/mcp-server/mcp-server-schema";
import { isUuid } from "@repo/contract/text";
import { and, asc, count, eq, inArray, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { mcpServers } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";
import pTimeout from "p-timeout";
import { z } from "zod";

import { openSecret, sealSecret } from "../crypto/secret-box";
import { badRequest, nameTaken, notFound } from "../errors";
import { isBlockedAddress } from "../postgres/ip-address";
import { assertAdmin } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";

type McpServerRow = typeof mcpServers.$inferSelect;

type CreateInput = z.infer<typeof createMcpServerInput>;

type UpdateInput = z.infer<typeof updateMcpServerInput>;

const CHECK_TIMEOUT_MS = 10_000;
const MANAGE = "manage the workspace's MCP servers";

const headersSchema = z.record(z.string(), z.string());

const mcpServerSecretAad = (row: Pick<McpServerRow, "id" | "workspaceId">) =>
  `mcp_server:${row.workspaceId}:${row.id}`;

const isProduction = () => process.env.NODE_ENV === "production";

const assertReachableUrl = async (url: string) => {
  const parsed = new URL(url);

  if (!isProduction()) {
    return;
  }

  if (parsed.protocol !== "https:") {
    throw badRequest("An MCP server's address must start with https://.");
  }

  const host = parsed.hostname.replaceAll(/^\[|\]$/gu, "");
  let addresses = [host];

  if (isIP(host) === 0) {
    try {
      const found = await lookup(host, { all: true });
      addresses = found.map((entry) => entry.address);
    } catch {
      throw badRequest(`Couldn't resolve ${host}.`);
    }
  }

  if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
    throw badRequest("That address is on a private network: an MCP server must be public.");
  }
};

const toDto = (row: McpServerRow, createdBy: string | null) =>
  ({
    allowedTools: row.allowedTools,
    createdAt: row.createdAt.toISOString(),
    createdBy,
    description: row.description,
    enabled: row.disabledAt === null,
    headerNames: row.headerNames,
    id: row.id,
    name: row.name,
    url: row.url,
  }) satisfies McpServer;

const present = async (rows: readonly McpServerRow[]) => {
  const ids = [
    ...new Set(rows.flatMap((row) => (row.createdByUserId === null ? [] : [row.createdByUserId]))),
  ];

  const names =
    ids.length === 0
      ? []
      : await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ids));

  const nameOf = new Map(names.map((row) => [row.id, row.name]));

  return rows.map((row) =>
    toDto(row, row.createdByUserId === null ? null : (nameOf.get(row.createdByUserId) ?? null)),
  );
};

const presentOne = async (row: McpServerRow) => {
  const [dto] = await present([row]);

  if (dto === undefined) {
    throw new Error("An MCP server presented nothing.");
  }

  return dto;
};

const findServer = (workspaceId: string, ref: string) =>
  db.query.mcpServers.findFirst({
    where: isUuid(ref) ? { id: ref, workspaceId } : { name: ref, workspaceId },
  });

const requireServer = async (workspace: WorkspaceContext, ref: string) => {
  const row = await findServer(workspace.workspaceId, ref.trim());

  if (!row) {
    throw notFound(`No MCP server "${ref}" in this workspace.`);
  }

  return row;
};

/** Its headers opened; a secret that no longer opens throws, so no request goes out without them. */
export const serverHeaders = async (row: McpServerRow) => {
  if (row.secrets === null) {
    return {};
  }

  return headersSchema.parse(JSON.parse(await openSecret(row.secrets, mcpServerSecretAad(row))));
};

const checkServer = async (url: string, headers: Record<string, string>) => {
  const client = new Client({ name: "dataembed", version: "1.0.0" });

  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers },
  });

  try {
    await pTimeout(client.connect(transport), { milliseconds: CHECK_TIMEOUT_MS });
    const { tools } = await pTimeout(client.listTools(), { milliseconds: CHECK_TIMEOUT_MS });

    return { ok: true as const, tools: tools.map((tool) => tool.name) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "It didn't answer.";

    return { message: `Couldn't list its tools: ${message}`, ok: false as const };
  } finally {
    await client.close().catch(() => null);
  }
};

const checkStored = async (row: McpServerRow) => {
  let headers: Record<string, string>;

  try {
    headers = await serverHeaders(row);
  } catch {
    return { message: "Its headers can't be opened: enter them again.", ok: false as const };
  }

  return await checkServer(row.url, headers);
};

export const listMcpServers = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select()
    .from(mcpServers)
    .where(eq(mcpServers.workspaceId, workspace.workspaceId))
    .orderBy(asc(mcpServers.name));

  return await present(rows);
};

export const checkMcpServer = async (workspace: WorkspaceContext, ref: string) => {
  assertAdmin(workspace, MANAGE);
  const row = await requireServer(workspace, ref);

  return await checkStored(row);
};

const sealedHeaders = async (row: McpServerRow, headers: Record<string, string>) =>
  Object.keys(headers).length === 0
    ? await Promise.resolve(null)
    : await sealSecret(JSON.stringify(headers), mcpServerSecretAad(row));

export const createMcpServer = async (workspace: WorkspaceContext, input: CreateInput) => {
  assertAdmin(workspace, MANAGE);
  await assertReachableUrl(input.url);

  const [counted] = await db
    .select({ n: count() })
    .from(mcpServers)
    .where(eq(mcpServers.workspaceId, workspace.workspaceId));

  if ((counted?.n ?? 0) >= MAX_MCP_SERVERS) {
    throw badRequest(`A workspace has at most ${MAX_MCP_SERVERS} MCP servers.`);
  }

  if ((await findServer(workspace.workspaceId, input.name)) !== undefined) {
    throw nameTaken(`There's already an MCP server named ${input.name}.`);
  }

  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(mcpServers)
      .values({
        allowedTools: input.allowedTools,
        createdByUserId: workspace.userId,
        description: input.description,
        headerNames: Object.keys(input.headers),
        name: input.name,
        workspaceId: workspace.workspaceId,
        url: input.url,
      })
      .returning();

    if (!row) {
      throw new Error("The MCP server wasn't created.");
    }

    const secrets = await sealedHeaders(row, input.headers);

    const [sealed] = await tx
      .update(mcpServers)
      .set({ secrets })
      .where(eq(mcpServers.id, row.id))
      .returning();

    return sealed ?? row;
  });

  const [server, check] = await Promise.all([
    presentOne(created),
    checkServer(created.url, input.headers),
  ]);

  return { check, server };
};

export const updateMcpServer = async (workspace: WorkspaceContext, input: UpdateInput) => {
  assertAdmin(workspace, MANAGE);
  const row = await requireServer(workspace, input.mcpServer);

  if (input.url !== undefined) {
    await assertReachableUrl(input.url);
  }

  const values: Partial<typeof mcpServers.$inferInsert> = {};
  const moved = input.url !== undefined || input.headers !== undefined;

  if (input.url !== undefined) {
    values.url = input.url;
  }

  if (input.description !== undefined) {
    values.description = input.description;
  }

  if (input.allowedTools !== undefined) {
    values.allowedTools = input.allowedTools;
  }

  if (input.enabled !== undefined) {
    values.disabledAt = input.enabled ? null : (row.disabledAt ?? new Date());
  }

  if (input.headers !== undefined) {
    values.headerNames = Object.keys(input.headers);
    values.secrets = await sealedHeaders(row, input.headers);
  }

  if (moved) {
    values.secretVersion = row.secretVersion + 1;
  }

  const [updated] = await db
    .update(mcpServers)
    .set(values)
    .where(eq(mcpServers.id, row.id))
    .returning();

  if (!updated) {
    throw notFound(`No MCP server "${input.mcpServer}" in this workspace.`);
  }

  const [server, check] = await Promise.all([
    presentOne(updated),
    input.headers === undefined ? checkStored(updated) : checkServer(updated.url, input.headers),
  ]);

  return { check, server };
};

export const deleteMcpServer = async (workspace: WorkspaceContext, ref: string) => {
  assertAdmin(workspace, MANAGE);
  const row = await findServer(workspace.workspaceId, ref.trim());

  if (!row) {
    return false;
  }

  const deleted = await db.delete(mcpServers).where(eq(mcpServers.id, row.id)).returning();

  return deleted.length > 0;
};

/** The servers a session may use: all that are on, or for an automation's run only those it names. */
export const sessionServers = async (workspaceId: string, only: readonly string[] | null) => {
  if (only !== null && only.length === 0) {
    return await Promise.resolve([]);
  }

  return await db
    .select()
    .from(mcpServers)
    .where(
      and(
        eq(mcpServers.workspaceId, workspaceId),
        isNull(mcpServers.disabledAt),
        only === null ? undefined : inArray(mcpServers.id, [...only]),
      ),
    )
    .orderBy(asc(mcpServers.name));
};
