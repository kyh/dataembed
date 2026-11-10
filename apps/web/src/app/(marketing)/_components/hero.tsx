import Link from "next/link";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import { buttonVariants } from "@repo/ui/components/button";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { AtRequestTime } from "@/lib/at-request-time";

import { Cross } from "./cross";
import { ProductPreview } from "./product-preview";
import { SessionCta } from "./session-cta";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { WaitlistCta } from "./waitlist-cta";
import { Wrapper } from "./wrapper";

const PILLARS = ["Your Postgres", "Your agent", "Your views", "Your plugins"];

/** The waitlist while sign-up is invite-only, else sign-up. */
const HeroCta = () =>
  SIGN_UP_GATE.kind === "invite-only" ? (
    <div className="mx-auto mt-8 flex max-w-md flex-col items-center gap-3">
      <WaitlistCta className="w-full" />
      <Text tag="p" variant="textSM" className="text-base-500">
        Invite-only for now. Invited, or let in?{" "}
        <Link href="/auth/register" className="text-base-300 underline">
          Create your account
        </Link>
        {" · "}
        <Link href="/docs" className="text-base-300 underline">
          Read the docs
        </Link>
      </Text>
    </div>
  ) : (
    <div className="mt-8 flex w-full flex-wrap items-center justify-center gap-2">
      <SessionCta
        variant="alternative"
        signedIn={{ href: APP_ENTRY_PATH, label: "Open your workspace" }}
        signedOut={{ href: "/auth/register", label: "Get started" }}
      />
      <Link href="/docs" className={buttonVariants({ variant: "muted" })}>
        Read the docs
      </Link>
    </div>
  );

// The invite-only CTA's height (two lines of text under the form): every Vercel deployment's.
const CTA_SHELL = <div className="mt-8 min-h-22" />;

export const Hero = () => (
  <section>
    <Wrapper variant="standard" className="relative pt-28 pb-16 lg:pt-32">
      <Cross className="-top-[0.6rem] -right-[0.65rem] z-51" />
      <Cross className="-top-[0.6rem] -left-[0.65rem] z-51" />
      <StripesBG
        variant="base"
        className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/3 border-t p-20"
      />
      <div className="relative text-center text-balance">
        <ul
          aria-label="What's yours"
          className="text-base-400 mx-auto mb-6 flex w-fit flex-wrap justify-center gap-x-3 gap-y-1 font-mono text-xs uppercase"
        >
          {PILLARS.map((pillar, index) => (
            <li key={pillar} className="flex items-center gap-3">
              {index > 0 ? (
                <span aria-hidden="true" className="text-base-700">
                  /
                </span>
              ) : null}
              {pillar}
            </li>
          ))}
        </ul>
        <Text tag="h1" variant="displayXL" className="font-display tracking-tight text-white">
          The CRM you can rebuild.
        </Text>
        <Text tag="p" variant="textBase" className="text-base-400 mx-auto mt-4 max-w-2xl">
          A CRM is a view on a database. Every table in your Postgres is browsable and editable in
          place, an agent can do anything you can (or bring your own over MCP), and views, layouts
          and plugins change when you ask, for you or for everyone.
        </Text>
        <AtRequestTime fallback={CTA_SHELL}>{HeroCta}</AtRequestTime>
      </div>
      <div className="relative mt-14">
        <ProductPreview />
      </div>
    </Wrapper>
  </section>
);
