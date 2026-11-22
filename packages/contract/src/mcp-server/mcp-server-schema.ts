import { z } from "zod";

const MCP_SERVER_NAME = /^[a-z][a-z0-9-]{0,30}$/u;

const RESERVED_NAMES: ReadonlySet<string> = new Set(["dataembed", "eve"]);

export const MAX_MCP_SERVERS = 20;
const MAX_HEADERS = 10;
const MAX_ALLOWED_TOOLS = 100;

const mcpServerNameSchema = z
  .string()
  .trim()
  .regex(MCP_SERVER_NAME, "Lowercase letters, digits and hyphens, starting with a letter")
  .refine((name) => !RESERVED_NAMES.has(name), "That name is taken by dataembed")
  .describe("Its name: its tools reach agents as <name>__<tool>");

const headerNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,64}$/u, "Letters, digits and hyphens");

const headersSchema = z
  .record(headerNameSchema, z.string().min(1).max(4000))
  .refine((headers) => Object.keys(headers).length <= MAX_HEADERS, `At most ${MAX_HEADERS} headers`)
  .describe("Headers sent with every request, such as Authorization: Bearer <token>; kept sealed");

const serverUrlSchema = z
  .url({ protocol: /^https?$/u })
  .max(2000)
  .refine((typed) => {
    const parsed = new URL(typed);

    return parsed.username === "" && parsed.password === "";
  }, "Put credentials in a header, not in the address: agents can read the address")
  .describe("Its streamable HTTP endpoint");

const allowedToolsSchema = z
  .array(z.string().trim().min(1).max(200))
  .max(MAX_ALLOWED_TOOLS)
  .describe("Only these of its tools reach agents; empty: all of them");

export const mcpServerSchema = z.object({
  allowedTools: z.array(z.string()),
  createdAt: z.string(),
  createdBy: z.string().nullable(),
  description: z.string(),
  enabled: z.boolean(),
  headerNames: z.array(z.string()),
  id: z.string(),
  name: z.string(),
  url: z.string(),
});

export type McpServer = z.infer<typeof mcpServerSchema>;

export const mcpServerRefInput = z.object({
  mcpServer: z.string().trim().min(1).max(100).describe("The server's name or id"),
});

export const createMcpServerInput = z.object({
  allowedTools: allowedToolsSchema.default([]),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe("What it reaches, for agents choosing its tools"),
  headers: headersSchema.default({}),
  name: mcpServerNameSchema,
  url: serverUrlSchema,
});

/** `headers` replaces every header when given; leave it out to keep them. */
export const updateMcpServerInput = mcpServerRefInput.extend({
  allowedTools: allowedToolsSchema.optional(),
  description: z.string().trim().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  headers: headersSchema.optional(),
  url: serverUrlSchema.optional(),
});

/** What connecting found: its tools by name, or why it failed. */
export const mcpServerCheckSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), tools: z.array(z.string()) }),
  z.object({ message: z.string(), ok: z.literal(false) }),
]);
