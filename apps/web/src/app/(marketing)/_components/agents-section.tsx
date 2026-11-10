import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { buttonVariants } from "@repo/ui/components/button";

import { agentCatalog } from "@repo/contract/agent-catalog";
import { roleCeiling, scopeReaches } from "@repo/contract/access";
import { APP_URL } from "@repo/service/auth/app-url";
import { claudeCodeSignInCommand } from "@/lib/agent/connect-snippets";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

/** The tools every member's agent can get: the ones a member's scope reaches. */
const TOOLS = agentCatalog()
  .filter(({ access }) => scopeReaches(roleCeiling("member"), access.scope))
  .map((tool) => tool.name);

/**
 * At request time, as a build doesn't know where it ends up served. Not from the Host header
 * (`pageOrigin`), which anyone can set on this public page: a cache in front would hand their host
 * to the next visitor. `APP_URL` is what the MCP server calls itself anyway.
 */
const McpCommand = async () => {
  await connection();
  return <code>{claudeCodeSignInCommand(APP_URL)}</code>;
};

/** Bring-your-own agent: the shared tool list and the one command that connects Claude Code. */
export const AgentsSection = () => (
  <MarketingSection id="agents" className="pb-16">
    <div className="relative grid gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center">
      <div className="max-w-xl text-balance">
        <Text tag="h2" variant="displayMD" className="font-display text-white">
          Bring your own agent
        </Text>
        <Text tag="p" variant="textBase" className="text-base-500 mt-4">
          Everything you can do in the app is a tool, built from the API contract. Dataembed&apos;s
          own agent uses the same MCP tools as yours: sign your agent in, or give it a read, write
          or admin key. What can&apos;t be undone waits for a person&apos;s approval, whichever
          agent asks, and every change lands in the activity log under the agent&apos;s name.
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
          <Link href="/docs/agents" className={buttonVariants({ variant: "muted" })}>
            Connect an agent
          </Link>
          <Link href="/docs/api" className={buttonVariants({ variant: "muted" })}>
            The REST API
          </Link>
        </div>
      </div>
      <div className="bg-base-900 border-base-800 relative overflow-hidden rounded-xl border">
        <div className="border-base-800 text-base-500 flex items-center gap-1.5 border-b px-4 py-2.5 font-mono text-xs">
          <span className="bg-base-700 size-2 rounded-full" />
          <span className="bg-base-700 size-2 rounded-full" />
          <span className="bg-base-700 size-2 rounded-full" />
          <span className="ml-2">terminal</span>
        </div>
        <pre className="text-base-200 p-4 font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap">
          <Suspense fallback={<code>{claudeCodeSignInCommand("https://<your-dataembed>")}</code>}>
            <McpCommand />
          </Suspense>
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
  </MarketingSection>
);
