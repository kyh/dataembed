#!/usr/bin/env node
import { text } from "node:stream/consumers";

import { agentCatalog, agentToolAt, toolDescription } from "@repo/contract/agent-catalog";
import { procedureNameOf } from "@repo/contract/procedure-path";

import { requestFor } from "./command.ts";
import { commandEnv } from "./env.ts";

const run = async () => {
  const [command, input, extra] = process.argv.slice(2);

  if (extra !== undefined) {
    throw new Error("Expected one JSON object or - for standard input.");
  }

  if (command === undefined || command === "--help") {
    return "dataembed list | dataembed <namespace.operation> [--help | JSON | -]\nSet DATAEMBED_URL, DATAEMBED_WORKSPACE and DATAEMBED_API_KEY.";
  }

  if (command === "list") {
    return agentCatalog()
      .map((tool) => `${procedureNameOf(tool.path)}\t${tool.access.scope}\t${tool.summary}`)
      .join("\n");
  }

  if (input === "--help") {
    const tool = agentToolAt(command);

    if (!tool) {
      throw new Error(`Unknown command ${command}.`);
    }

    return toolDescription(tool);
  }

  const request = requestFor(
    command,
    input === "-" ? await text(process.stdin) : (input ?? "{}"),
    commandEnv(),
  );

  const response = await fetch(request);

  if (!response.ok) {
    process.exitCode = 1;
  }

  return await response.text();
};

try {
  process.stdout.write(`${await run()}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "Command failed."}\n`);
  process.exitCode = 1;
}
