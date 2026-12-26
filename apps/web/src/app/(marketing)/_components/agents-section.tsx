import { APP_URL } from "@repo/service/auth/app-url";
import Link from "next/link";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";
import { claudeCodeSignInCommand } from "#/lib/agent/connect-snippets.ts";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

import { Grid } from "./grid.tsx";
import { MEMBER_TOOLS } from "./member-tools.ts";
import { Wrapper } from "./wrapper.tsx";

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
      <p className="text-foreground">
        &gt; Which plants due online this month aren&apos;t half built?
      </p>
      <p className="mt-2">● dataembed - records_list (object: projects)</p>
      <p>{'● dataembed - plugins_create (manifest: { id: "ws-due-this-month", … })'}</p>
      <p className="mt-2">
        Three: Maricopa Solar, Mammoth Central II and Sunfish Solar 2. They have a page now, Due
        this month.
      </p>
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
          Everything you can do in the app is a tool, built from the API contract: query, read and
          write records, build pages and dashboards. Sign your agent in, or give it a read, write or
          admin key. A delete waits for an owner or admin, whichever agent asks, unless they chose
          to always allow it, and every change lands in the activity log under the agent&apos;s
          name.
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
