import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";

import { agentCatalog } from "@repo/contract/agent-catalog";
import { roleCeiling, scopeReaches } from "@repo/contract/access";
import { APP_URL } from "@repo/service/auth/app-url";
import { claudeCodeSignInCommand } from "@/lib/agent/connect-snippets";
import { AtRequestTime } from "@/lib/at-request-time";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

/** The tools every member's agent can get: the ones a member's scope reaches. */
const TOOLS = agentCatalog()
  .filter(({ access }) => scopeReaches(roleCeiling("member"), access.scope))
  .map((tool) => tool.name);

/**
 * Not from the Host header, which anyone can set on this public page: a cache in front would hand
 * their host to the next visitor. `APP_URL` is what the MCP server calls itself.
 */
const McpCommand = () => (
  <AtRequestTime fallback={<code>{claudeCodeSignInCommand("https://<your-dataembed>")}</code>}>
    {() => <code>{claudeCodeSignInCommand(APP_URL)}</code>}
  </AtRequestTime>
);

const POINTS = [
  {
    description: "Sign your agent in, or give it a read, write or admin key.",
    title: "Sign in, or use a key",
  },
  {
    description: "What can't be undone waits for a person's approval, whichever agent asks.",
    title: "Approval for what can't be undone",
  },
  {
    description: "Every change lands in the activity log under the agent's name.",
    title: "Every change logged",
  },
];

/** Bring-your-own agent: the shared tool list and the one command that connects Claude Code. */
export const AgentsSection = () => (
  <MarketingSection
    id="agents"
    bleed={
      <div className="border-base-800 grid grid-cols-1 gap-px border-t lg:grid-cols-3">
        <div className="bg-accent-vertical-stripes p-8 lg:col-span-2">
          <div className="border-base-800 bg-base-950 border">
            <div className="border-base-800 flex items-center justify-between border-b px-4 py-3">
              <Text tag="p" variant="textXS" className="text-white">
                Terminal
              </Text>
              <Text tag="p" variant="textXS" className="text-base-400">
                Claude Code
              </Text>
            </div>
            <pre className="text-base-200 p-4 font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap">
              <McpCommand />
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
        <ul className="flex flex-col gap-px">
          {POINTS.map((point) => (
            <li key={point.title} className="bg-base-900 flex-1 p-8">
              <Text tag="h3" variant="textBase" className="text-white">
                {point.title}
              </Text>
              <Text tag="p" variant="textSM" className="text-base-400 mt-2 text-balance">
                {point.description}
              </Text>
            </li>
          ))}
        </ul>
      </div>
    }
  >
    <div className="relative max-w-2xl text-balance">
      <Text tag="h2" variant="displayMD" className="font-display text-white">
        Bring your own agent
      </Text>
      <Text tag="p" variant="textBase" className="text-base-400 mt-4">
        Everything you can do in the app is a tool, built from the API contract. Dataembed&apos;s
        own agent uses the same MCP tools as yours.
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
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Link href="/docs/agents" className={buttonVariants({ variant: "alternative" })}>
          Connect an agent
        </Link>
        <Link href="/docs/api" className={buttonVariants({ variant: "muted" })}>
          The REST API
        </Link>
      </div>
    </div>
  </MarketingSection>
);
