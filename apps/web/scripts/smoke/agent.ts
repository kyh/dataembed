import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonFromText } from "@repo/contract/value/value-text";
import { z } from "zod";

import { runFetch } from "./client-address";

const textContentSchema = z.object({
  content: z.array(z.object({ text: z.string(), type: z.literal("text") })).min(1),
  isError: z.boolean().optional(),
});

const toolIndexSchema = z.object({ tools: z.array(z.object({ name: z.string() })) });

/** An outside agent on an API key, over MCP as agents reach it. */
export const connectAgent = async (origin: string, bearer: string) => {
  const transport = new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), {
    authProvider: { token: async () => await Promise.resolve(bearer) },
    fetch: runFetch,
  });

  const client = new Client(
    { name: "dataembed-smoke", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );

  await client.connect(transport);

  const call = async (name: string, args: JsonObject = {}) => {
    const result = await client.callTool({ arguments: args, name });
    const parsed = textContentSchema.parse(result);

    return {
      isError: parsed.isError === true,
      text: parsed.content.map((part) => part.text).join("\n"),
    };
  };

  return {
    call,
    close: async () => {
      await client.close();
    },
    toolNames: async () => {
      const index = await call("tools_search");
      const { tools } = toolIndexSchema.parse(jsonFromText(index.text));

      return tools.map((tool) => tool.name);
    },
  };
};
