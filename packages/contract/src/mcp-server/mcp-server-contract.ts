import { z } from "zod";

import { AGENT_READ } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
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
  check: workspaceProcedure({
    summary: "Check an MCP server",
    description: "Connects to a workspace MCP server and lists its tools, or says why it can't.",
    access: { adminOnly: true, callers: "people", kind: "read", reason: CREDENTIALS },
  })
    .input(mcpServerRefInput)
    .output(z.object({ check: mcpServerCheckSchema })),

  create: workspaceProcedure({
    summary: "Add an MCP server",
    description:
      "Adds an MCP server the workspace's agents may use: the copilot and jobs get its tools, an automation only when it names it. Its headers are sealed and never shown again. Answers what connecting to it found.",
    access: {
      adminOnly: true,
      callers: "people",
      invalidates: ["mcpServers"],
      kind: "write",
      openWorld: true,
      reason: CREDENTIALS,
    },
  })
    .input(createMcpServerInput)
    .output(checkedOutput),

  delete: workspaceProcedure({
    summary: "Remove an MCP server",
    description:
      "Removes an MCP server: agents lose its tools from their next step, and automations that named it go on without it.",
    access: {
      adminOnly: true,
      callers: "people",
      destructive: true,
      idempotent: true,
      invalidates: ["mcpServers", "automations"],
      irreversible: true,
      kind: "write",
      reason: CREDENTIALS,
    },
  })
    .input(mcpServerRefInput)
    .output(z.object({ deleted: z.boolean() })),

  list: workspaceProcedure({
    summary: "List MCP servers",
    description:
      "The workspace's MCP servers agents may use: name, description, address, on or off, allowed tools.",
    access: AGENT_READ,
  }).output(z.object({ servers: z.array(mcpServerSchema) })),

  update: workspaceProcedure({
    summary: "Change an MCP server",
    description:
      "Changes an MCP server's address, description, headers (all of them, when given), allowed tools, or turns it off or on. Answers what connecting to it found.",
    access: {
      adminOnly: true,
      callers: "people",
      invalidates: ["mcpServers"],
      kind: "write",
      openWorld: true,
      reason: CREDENTIALS,
    },
  })
    .input(updateMcpServerInput)
    .output(checkedOutput),
};
