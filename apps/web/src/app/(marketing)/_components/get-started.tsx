import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import Link from "next/link";

import { ShaderPanel } from "#/components/site/shader-panel.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

import { Grid } from "./grid.tsx";
import { MockCard, MockChip } from "./mock-card.tsx";
import { WaitlistCta } from "./waitlist-cta.tsx";
import { Wrapper } from "./wrapper.tsx";

const DocsLink = () => (
  <Link href="/docs/getting-started" className={siteButtonVariants({ variant: "card" })}>
    Getting started
  </Link>
);

const WaitlistClosing = () => (
  <>
    <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
      <TwoTone lead="Join the waitlist." rest="Dataembed is invite-only for now." />
    </Text>
    <div>
      <Text className="text-muted-foreground max-w-sm text-pretty">
        Leave your email and we&apos;ll write once you&apos;re in; then connect your Postgres or
        start on a demo database and ask for the first thing you need.
      </Text>
      <div className="mt-8 flex max-w-md flex-col items-start gap-2">
        <WaitlistCta className="w-full" />
        <DocsLink />
      </div>
    </div>
  </>
);

const SignUpClosing = () => (
  <>
    <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
      <TwoTone lead="Make it yours." rest="Your data stays where it is." />
    </Text>
    <div>
      <Text className="text-muted-foreground max-w-sm text-pretty">
        Create a workspace, then connect your Postgres or start on a demo database and ask for the
        first thing you need. Hand your own agent a key when you&apos;re ready.
      </Text>
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Link href="/auth/register" className={siteButtonVariants()}>
          Create your workspace
        </Link>
        <DocsLink />
      </div>
    </div>
  </>
);

const Closing = () =>
  SIGN_UP_GATE.kind === "invite-only" ? <WaitlistClosing /> : <SignUpClosing />;

const CLOSING_SHELL = (
  <div className="invisible contents">
    <WaitlistClosing />
  </div>
);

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
          <AtRequestTime fallback={CLOSING_SHELL}>{Closing}</AtRequestTime>
        </div>
        <ShaderPanel seed={11} className="col-span-12 h-96 rounded-lg lg:col-span-6">
          <ConnectStill />
        </ShaderPanel>
      </Grid>
    </Wrapper>
  </section>
);
