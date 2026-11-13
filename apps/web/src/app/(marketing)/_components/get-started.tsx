import Link from "next/link";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import { sampleAvailable } from "@repo/service/sample/sample-database";

import { ShaderPanel } from "@/components/site/shader-panel";
import { siteButtonVariants } from "@/components/site/site-button";
import { Text, TwoTone } from "@/components/site/text";
import { AtRequestTime } from "@/lib/at-request-time";

import { Grid } from "./grid";
import { MockCard, MockChip } from "./mock-card";
import { WaitlistCta } from "./waitlist-cta";
import { Wrapper } from "./wrapper";

const DocsLink = () => (
  <Link href="/docs/getting-started" className={siteButtonVariants({ variant: "card" })}>
    Getting started
  </Link>
);

const firstData = () =>
  sampleAvailable()
    ? "connect your Postgres or start on the sample database"
    : "connect your Postgres";

/** The closing call to action: the waitlist while sign-up is invite-only, else sign-up. */
const Closing = () =>
  SIGN_UP_GATE.kind === "invite-only" ? (
    <>
      <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
        <TwoTone lead="Join the waitlist." rest="Dataembed is invite-only for now." />
      </Text>
      <div>
        <Text className="text-muted-foreground max-w-sm text-pretty">
          Leave your email and we&apos;ll write once you&apos;re in; then {firstData()}.
        </Text>
        <div className="mt-8 flex max-w-md flex-col items-start gap-2">
          <WaitlistCta className="w-full" />
          <DocsLink />
        </div>
      </div>
    </>
  ) : (
    <>
      <Text tag="h2" variant="displaySM" className="font-medium tracking-tight text-balance">
        <TwoTone lead="Start with a workspace." rest="Keep your data where it is." />
      </Text>
      <div>
        <Text className="text-muted-foreground max-w-sm text-pretty">
          Create a workspace, then {firstData()}. Turn on plugins and hand your agent a key when
          you&apos;re ready.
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
          <AtRequestTime>{Closing}</AtRequestTime>
        </div>
        <ShaderPanel seed={11} className="col-span-12 h-96 rounded-lg lg:col-span-6">
          <ConnectStill />
        </ShaderPanel>
      </Grid>
    </Wrapper>
  </section>
);
