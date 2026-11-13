import Link from "next/link";

import { APP_URL } from "@repo/service/auth/app-url";
import { ShaderPanel } from "@/components/site/shader-panel";
import { siteButtonVariants } from "@/components/site/site-button";
import { Text, TwoTone } from "@/components/site/text";
import { claudeCodeSignInCommand } from "@/lib/agent/connect-snippets";
import { AtRequestTime } from "@/lib/at-request-time";

import { Grid } from "./grid";
import { MEMBER_TOOLS } from "./member-tools";
import { Wrapper } from "./wrapper";

/**
 * Not from the Host header, which anyone can set on this public page: a cache in front would hand
 * their host to the next visitor. `APP_URL` is what the MCP server calls itself.
 */
const McpCommand = () => (
  <AtRequestTime fallback={<code>{claudeCodeSignInCommand("https://<your-dataembed>")}</code>}>
    {() => <code>{claudeCodeSignInCommand(APP_URL)}</code>}
  </AtRequestTime>
);

const Terminal = () => (
  <div className="bg-background relative w-full max-w-md rounded-xl p-5 font-mono text-xs">
    <div aria-hidden="true" className="text-muted-foreground flex items-center gap-1.5">
      <span className="bg-border size-2 rounded-full" />
      <span className="bg-border size-2 rounded-full" />
      <span className="bg-border size-2 rounded-full" />
      <span className="ml-2">terminal</span>
    </div>
    <pre className="text-foreground mt-4 leading-relaxed wrap-break-word whitespace-pre-wrap">
      <McpCommand />
    </pre>
    <div className="bg-muted text-muted-foreground mt-4 rounded-lg p-3 leading-relaxed">
      <p className="text-foreground">&gt; Which deals closing this month have no next step?</p>
      <p className="mt-2">● dataembed - records_list (object: deals)</p>
      <p>● dataembed - records_update (object: deals, recordId: 18)</p>
      <p className="mt-2">Two deals had no next step; I added one to Globex renewal.</p>
    </div>
  </div>
);

/** Bring-your-own agent: the one command that connects Claude Code, and the tools it gets. */
export const AgentsSection = () => (
  <section id="agents">
    <Wrapper className="py-24">
      <Grid className="items-end gap-y-6">
        <Text
          tag="h2"
          variant="displaySM"
          className="col-span-12 font-medium tracking-tight text-balance lg:col-span-6"
        >
          <TwoTone lead="Bring your own agent." rest="It gets the same tools as ours." />
        </Text>
        <Text className="text-muted-foreground col-span-12 text-pretty lg:col-span-4 lg:col-start-9">
          Everything you can do in the app is a tool, built from the API contract. Sign your agent
          in, or give it a read, write or admin key. What can&apos;t be undone waits for a
          person&apos;s approval, whichever agent asks, and every change lands in the activity log
          under the agent&apos;s name.
        </Text>
      </Grid>
      <Grid className="mt-12 gap-y-6">
        <ShaderPanel seed={12} className="col-span-12 min-h-112 lg:col-span-7">
          <Terminal />
        </ShaderPanel>
        <div className="bg-muted col-span-12 flex flex-col justify-between gap-y-12 rounded-xl p-6 lg:col-span-5">
          <div>
            <Text tag="h3" variant="textXL" className="tracking-tight">
              <TwoTone lead={`${MEMBER_TOOLS.length} tools`} rest="for every member's agent" />
            </Text>
            <ul aria-label="Agent tools" className="mt-6 flex flex-wrap gap-1.5">
              {MEMBER_TOOLS.map((tool) => (
                <li
                  key={tool}
                  className="bg-background text-muted-foreground rounded-md px-2 py-0.5 font-mono text-xs"
                >
                  {tool}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/docs/agents" className={siteButtonVariants()}>
              Connect an agent
            </Link>
            <Link href="/docs/api" className={siteButtonVariants({ variant: "card" })}>
              The REST API
            </Link>
          </div>
        </div>
      </Grid>
    </Wrapper>
  </section>
);
