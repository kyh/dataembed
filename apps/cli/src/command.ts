import { agentToolAt } from "@repo/contract/agent-catalog";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";

import type { CommandEnv } from "./env.ts";

export const requestFor = (name: string, text: string, env: CommandEnv) => {
  const tool = agentToolAt(name);

  if (!tool) {
    throw new Error(`Unknown command ${name}. Run dataembed list.`);
  }

  const {
    DATAEMBED_API_KEY: key = "",
    DATAEMBED_URL: url = "",
    DATAEMBED_WORKSPACE: workspace = "",
  } = env;

  if (!key || !url || !workspace) {
    throw new Error("Set DATAEMBED_URL, DATAEMBED_WORKSPACE and DATAEMBED_API_KEY.");
  }

  const { protocol, hostname, origin } = new URL(url);

  if (
    protocol !== "https:" &&
    !(protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname))
  ) {
    throw new Error("Use HTTPS or a local development server.");
  }

  const input = jsonObjectSchema.parse(JSON.parse(text));

  if (input.workspace !== undefined && input.workspace !== workspace) {
    throw new Error("Input names a different workspace.");
  }

  return new Request(`${origin}/api/v1/${tool.path.join("/")}`, {
    method: "POST",
    redirect: "error",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ ...input, workspace }),
  });
};
