import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import Link from "next/link";

import { PaintShader } from "#/components/site/paint-shader.tsx";
import { siteButtonVariants } from "#/components/site/site-button.ts";
import { Text, TwoTone } from "#/components/site/text.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";
import { siteConfig } from "#/lib/site-config.ts";

import dashboard from "../_assets/dashboard.webp";
import { AppShot } from "./app-shot.tsx";
import { Grid } from "./grid.tsx";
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
        <a href={siteConfig.repository} className={INLINE_LINK}>
          Read the source
        </a>
      </Text>
    </div>
  ) : (
    <div className="mt-8 flex flex-wrap items-center gap-2">
      <SessionCta
        signedIn={{ href: APP_ENTRY_PATH, label: "Open your workspace" }}
        signedOut={{ href: "/auth/register", label: "Get started" }}
      />
      <a href={siteConfig.repository} className={siteButtonVariants({ variant: "muted" })}>
        View on GitHub
      </a>
    </div>
  );

const CTA_SHELL = <div className="mt-8 min-h-22" />;

export const Hero = () => (
  <section>
    <Wrapper className="pt-15 pb-3 lg:h-svh">
      <Grid className="h-full gap-y-12 pt-3">
        <div className="col-span-12 flex flex-col justify-between gap-y-24 lg:col-span-5 lg:py-12">
          <Text tag="h1" variant="displayMD" className="font-medium tracking-tight text-balance">
            <TwoTone
              lead="Ask your Postgres anything."
              rest="Get a live dashboard you can act on."
            />
          </Text>
          <div>
            <Text className="text-muted-foreground max-w-md text-pretty">
              Open source. Connect your Postgres, ask a question in plain words, and get a dashboard
              that reads your tables live, with filters, the change from before and the SQL behind
              every number. Then fix what you find in the same place: edit a record and Undo is one
              click away.
            </Text>
            <AtRequestTime fallback={CTA_SHELL}>{HeroCta}</AtRequestTime>
          </div>
        </div>
        <ScrollWindow className="bg-muted relative col-span-12 h-96 overflow-hidden rounded-xl lg:col-span-7 lg:h-full">
          <PaintShader seed={1} className="absolute inset-0 size-full" />
          <div className="relative size-full overflow-hidden pt-12 pl-8 lg:pt-16 lg:pl-12">
            <AppShot
              src={dashboard}
              alt="A Pipeline review dashboard: period and owner filters, four numbers with their change from the period before, a monthly chart and a funnel of how far deals get"
              sizes="(min-width: 64rem) 75vw, 150vw"
              preload
              className="h-auto w-[150%] max-w-none rounded-r-none rounded-b-none lg:w-[145%]"
            />
          </div>
        </ScrollWindow>
      </Grid>
    </Wrapper>
  </section>
);
