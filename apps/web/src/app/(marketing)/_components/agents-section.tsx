import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { agentCatalog } from "@repo/contract/agent-catalog";
import { isAdminScope } from "@repo/contract/access";

import { siteConfig } from "@/lib/site-config";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

/** The tools every member's agent can get: the ones behind the standard scopes. */
const TOOLS = agentCatalog()
  .filter(({ access }) => access.scope === null || !isAdminScope(access.scope))
  .map((tool) => tool.name);

const COMMAND = `claude mcp add --transport http dataembed \\
  ${siteConfig.url}/api/mcp`;

/** Bring-your-own agent: the shared tool list and the one command that connects Claude Code. */
export const AgentsSection = () => (
  <section>
    <Wrapper
      id="agents"
      variant="standard"
      className="border-base-800 relative scroll-mt-24 border-t pt-24 pb-16 lg:pt-32"
    >
      <Cross className="-top-[0.6rem] -right-[0.65rem]" />
      <Cross className="-top-[0.6rem] -left-[0.65rem]" />
      <StripesBG
        variant="base"
        className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/5 border-t"
      />
      <div className="relative grid gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center">
        <div className="max-w-xl text-balance">
          <Text tag="h2" variant="displayMD" className="font-display text-white">
            Bring your own agent
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Everything you can do in the grid is a tool. The built-in copilot uses them with your
            approval; your agent signs in and uses the same ones over MCP, limited to what you
            allow. Every change lands in the record&apos;s activity under the agent&apos;s name.
          </Text>
          <ul aria-label="Agent tools" className="mt-6 flex flex-wrap gap-1.5">
            {TOOLS.map((tool) => (
              <li
                key={tool}
                className="border-base-700 text-base-300 rounded-md border px-2 py-0.5 font-mono text-xs"
              >
                {tool}
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap gap-2">
            <Button variant="muted" render={<Link href="/docs/agents" />} nativeButton={false}>
              Connect an agent
            </Button>
            <Button variant="muted" render={<Link href="/docs/api" />} nativeButton={false}>
              The REST API
            </Button>
          </div>
        </div>
        <div className="bg-base-900 border-base-800 relative overflow-hidden rounded-xl border">
          <div className="border-base-800 text-base-500 flex items-center gap-1.5 border-b px-4 py-2.5 font-mono text-xs">
            <span className="bg-base-700 size-2 rounded-full" />
            <span className="bg-base-700 size-2 rounded-full" />
            <span className="bg-base-700 size-2 rounded-full" />
            <span className="ml-2">terminal</span>
          </div>
          <pre className="text-base-200 overflow-x-auto p-4 font-mono text-xs leading-relaxed">
            <code>{COMMAND}</code>
          </pre>
          <div className="border-base-800 text-base-400 border-t p-4 font-mono text-xs leading-relaxed">
            <p className="text-white">&gt; Which deals closing this month have no next step?</p>
            <p className="mt-2">● dataembed - records_list (object: deals)</p>
            <p>● dataembed - records_update (object: deals, recordId: 18)</p>
            <p className="text-base-500 mt-2">
              Two deals had no next step; I added one to Globex renewal.
            </p>
          </div>
        </div>
      </div>
    </Wrapper>
  </section>
);
