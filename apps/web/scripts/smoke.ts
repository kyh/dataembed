import assert from "node:assert/strict";

import { z } from "zod";

import { connectAgent } from "./smoke/agent";
import { runFetch } from "./smoke/client-address";
import { mcpConformance } from "./smoke/mcp-conformance";
import { api, browserFetch, firstWorkspace, giveSample, signIn } from "./smoke/people";

const keyTokenOf = z.object({ token: z.string().startsWith("de_") });

const origin = process.env.RUNTIME_ORIGIN ?? "http://localhost:3000";
const started = Date.now();

const step = async (title: string, run: () => Promise<void>) => {
  const at = Date.now();
  await run();
  console.log(`PASS ${title} (${((Date.now() - at) / 1000).toFixed(1)}s)`);
};

const answers = async (path: string) => {
  const response = await runFetch(`${origin}${path}`);
  assert.equal(response.status, 200, `${path} answers ${response.status}`);
};

console.log(`Smoke against ${origin}`);

await step("the app and the agent answer", async () => {
  await answers("/auth/login");
  await answers("/eve/v1/health");
});

const owner = await signIn(origin, `smoke-${started.toString(36)}@dataembed.local`, "Sam Smoke");
const { slug } = await firstWorkspace(owner);

await step("a new person connects the sample and reads its records", async () => {
  await giveSample(owner, slug);
  const { records } = await api(owner).records.list({ object: "companies", workspace: slug });
  assert.ok(records.length > 0, "the sample has companies");
});

await step("the workspace page renders signed in", async () => {
  const response = await browserFetch(owner, `/${slug}`);
  assert.equal(response.status, 200, `/${slug} answers ${response.status}`);
});

await step("an agent with a key lists the tools and reads records over MCP", async () => {
  const made = await api(owner).apiKeys.create({ name: "Smoke", scope: "read", workspace: slug });
  const { token } = keyTokenOf.parse(made);
  const agent = await connectAgent(origin, token);

  try {
    const tools = await agent.toolNames();
    assert.ok(tools.includes("records_list"), "records_list is listed");

    const read = await agent.call("records_list", { object: "companies" });
    assert.equal(read.isError, false, `records_list: ${read.text}`);
  } finally {
    await agent.close();
  }
});

await step("MCP passes MCPJam conformance on both protocol eras", async () => {
  const made = await api(owner).apiKeys.create({
    name: "Conformance",
    scope: "read",
    workspace: slug,
  });

  const { token } = keyTokenOf.parse(made);
  const failed = await mcpConformance(`${origin}/mcp`, token);
  assert.deepEqual(failed, [], `MCPJam failed on ${failed.join(", ")}`);
});

console.log(`All passed (${((Date.now() - started) / 1000).toFixed(1)}s).`);
