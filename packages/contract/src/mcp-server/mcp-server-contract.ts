import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  createMcpServerInput,
  mcpServerCheckSchema,
  mcpServerRefInput,
  mcpServerSchema,
  updateMcpServerInput,
} from "./mcp-server-schema.ts";

const CREDENTIALS =
  "It takes credentials, which never pass through a model: Settings > MCP servers.";

const checkedOutput = z.object({ check: mcpServerCheckSchema, server: mcpServerSchema });

export const mcpServerContract = {
  check: workspaceBase
    .meta(
      openapi({
        description:
          "Connects to a workspace MCP server and lists its tools, or says why it can't.",
        summary: "Check an MCP server",
      }),
      access({ callers: "people", kind: "read", reason: CREDENTIALS }),
    )
    .input(mcpServerRefInput)
    .output(z.object({ check: mcpServerCheckSchema })),

  create: workspaceBase
    .meta(
      openapi({
        description:
          "Adds an MCP server the workspace's agents may use: the copilot and jobs get its tools, an automation only when it names it. Its headers are sealed and never shown again. Answers what connecting to it found.",
        summary: "Add an MCP server",
      }),
      access({
        callers: "people",
        invalidates: ["mcpServers"],
        kind: "write",
        openWorld: true,
        reason: CREDENTIALS,
      }),
    )
    .input(createMcpServerInput)
    .output(checkedOutput),

  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Removes an MCP server: agents lose its tools from their next step, and automations that named it go on without it.",
        summary: "Remove an MCP server",
      }),
      access({
        callers: "people",
        destructive: true,
        idempotent: true,
        invalidates: ["mcpServers", "automations"],
        irreversible: true,
        kind: "write",
        reason: CREDENTIALS,
      }),
    )
    .input(mcpServerRefInput)
    .output(z.object({ deleted: z.boolean() })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's MCP servers agents may use: name, description, address, on or off, allowed tools.",
        summary: "List MCP servers",
      }),
      access(AGENT_READ),
    )
    .output(z.object({ servers: z.array(mcpServerSchema) })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes an MCP server's address, description, headers (all of them, when given), allowed tools, or turns it off or on. Answers what connecting to it found.",
        summary: "Change an MCP server",
      }),
      access({
        callers: "people",
        invalidates: ["mcpServers"],
        kind: "write",
        openWorld: true,
        reason: CREDENTIALS,
      }),
    )
    .input(updateMcpServerInput)
    .output(checkedOutput),
};
