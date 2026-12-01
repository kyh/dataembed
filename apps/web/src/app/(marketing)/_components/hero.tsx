import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import { CheckIcon } from "lucide-react";
import Link from "next/link";

import { PaintShader } from "#/components/site/paint-shader.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";

import { Grid } from "./grid.tsx";
import { MockCard, MockChip } from "./mock-card.tsx";
import { ScrollWindow } from "./scroll-window.tsx";
import { SessionCta } from "./session-cta.tsx";
import { WaitlistCta } from "./waitlist-cta.tsx";
import { Wrapper } from "./wrapper.tsx";

const INLINE_LINK = "text-foreground hover:text-muted-foreground underline duration-200";

const HeroCta = () =>
  SIGN_UP_GATE.kind === "invite-only" ? (
    <div className="mt-8 flex max-w-md flex-col gap-3">
      <WaitlistCta />
      <Text variant="textSM" className="text-muted-foreground text-pretty">
        Invite-only for now. Invited, or let in?{" "}
        <Link href="/auth/register" className={INLINE_LINK}>
          Create your account
        </Link>
        {" · "}
        <Link href="/docs" className={INLINE_LINK}>
          Read the docs
        </Link>
      </Text>
    </div>
  ) : (
    <div className="mt-8 flex flex-wrap items-center gap-2">
      <SessionCta
        signedIn={{ href: APP_ENTRY_PATH, label: "Open your workspace" }}
        signedOut={{ href: "/auth/register", label: "Get started" }}
      />
      <Link href="/docs" className={siteButtonVariants({ variant: "muted" })}>
        Read the docs
      </Link>
    </div>
  );

const CTA_SHELL = <div className="mt-8 min-h-22" />;

const RecordStill = () => (
  <div className="flex w-72 flex-col gap-2">
    <MockCard className="h-56 justify-between">
      <p className="text-lg tracking-tight">
        <span className="text-foreground block">Globex</span>
        <span className="text-muted-foreground block">Companies · no website</span>
      </p>
      <div className="bg-muted flex items-center justify-between rounded-lg p-3">
        <span className="flex flex-col">
          <span className="text-foreground text-sm">Lead</span>
          <span className="text-muted-foreground text-xs">Stage, set by the copilot</span>
        </span>
        <MockChip className="bg-background">Undo</MockChip>
      </div>
    </MockCard>
    <MockCard className="flex-row items-center gap-3">
      <span className="bg-foreground text-background flex size-8 shrink-0 items-center justify-center rounded-full">
        <CheckIcon className="size-4" />
      </span>
      <span className="flex flex-col">
        <span className="text-foreground text-sm">Updated a record in companies</span>
        <span className="text-muted-foreground text-xs">Globex · stage: lead</span>
      </span>
    </MockCard>
  </div>
);

export const Hero = () => (
  <section>
    <Wrapper className="pt-15 pb-3 lg:h-svh">
      <Grid className="h-full gap-y-12 pt-3">
        <div className="col-span-12 flex flex-col justify-between gap-y-24 lg:col-span-5 lg:py-12">
          <Text tag="h1" variant="displayMD" className="font-medium tracking-tight text-balance">
            <TwoTone
              lead="The CRM you can rebuild."
              rest="Your Postgres, agent, views and plugins."
            />
          </Text>
          <div>
            <Text className="text-muted-foreground max-w-md text-pretty">
              A CRM is a view on a database. Every table in your Postgres is browsable and editable
              in place, an agent can do anything you can (or bring your own over MCP), and views,
              layouts and plugins change when you ask, for you or for everyone.
            </Text>
            <AtRequestTime fallback={CTA_SHELL}>{HeroCta}</AtRequestTime>
          </div>
        </div>
        <ScrollWindow className="bg-muted relative col-span-12 h-96 overflow-hidden rounded-xl lg:col-span-7 lg:h-full">
          <PaintShader seed={1} className="absolute inset-0 size-full" />
          <div className="relative flex size-full items-center justify-center p-6">
            <RecordStill />
          </div>
        </ScrollWindow>
      </Grid>
    </Wrapper>
  </section>
);
