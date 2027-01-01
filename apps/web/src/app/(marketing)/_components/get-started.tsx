import Link from "next/link";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";

import { Grid } from "./grid.tsx";
import { MacDownloadButton } from "./mac-download-button.tsx";
import { MacDownloadNote } from "./mac-download-note.tsx";
import { MockCard, MockChip } from "./mock-card.tsx";
import { Wrapper } from "./wrapper.tsx";

const ConnectStill = () => (
  <MockCard>
    <span className="flex items-center justify-between">
      <span className="text-foreground text-sm font-medium">Connect Postgres</span>
      <MockChip>New</MockChip>
    </span>
    <span className="bg-muted mt-5 flex items-center justify-between rounded-lg p-3 text-sm">
      <span className="text-muted-foreground">Host</span>
      <span className="text-foreground font-mono text-xs">db.example.com</span>
    </span>
    <span className="bg-muted mt-2 flex items-center justify-between rounded-lg p-3 text-sm">
      <span className="text-muted-foreground">TLS</span>
      <span className="text-foreground font-mono text-xs">verify-full</span>
    </span>
    <span className="bg-foreground text-background mt-2 flex h-8 items-center justify-center rounded-md text-xs">
      Connect
    </span>
  </MockCard>
);

export const GetStarted = () => (
  <section>
    <Wrapper className="py-24">
      <Grid className="bg-muted gap-y-2 rounded-xl p-2">
        <div className="col-span-12 flex flex-col justify-between gap-y-24 p-6 lg:col-span-6">
          <Text tag="h2" variant="displaySM" className="text-balance">
            <TwoTone lead="Make it yours." rest="Your data stays where it is." />
          </Text>
          <div>
            <Text tone="muted" className="max-w-sm text-pretty">
              Get the Mac app, then connect your Postgres or start on a demo database and ask for
              the first thing you need. Hand your own agent a key when you&apos;re ready.
            </Text>
            <div className="mt-8 mb-3 flex flex-wrap items-center gap-2">
              <MacDownloadButton />
              <Link
                href="/docs/getting-started"
                className={siteButtonVariants({ variant: "card" })}
              >
                Getting started
              </Link>
            </div>
            <MacDownloadNote />
          </div>
        </div>
        <ShaderPanel
          seed={11}
          corners="inner"
          className="col-span-12 h-96 lg:col-span-6 lg:h-auto lg:min-h-96"
        >
          <ConnectStill />
        </ShaderPanel>
      </Grid>
    </Wrapper>
  </section>
);
