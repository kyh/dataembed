import Link from "next/link";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import { sampleAvailable } from "@repo/service/sample/sample-database";
import { buttonVariants } from "@repo/ui/components/button";

import { AtRequestTime } from "@/lib/at-request-time";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";
import { WaitlistCta } from "./waitlist-cta";

const DocsLink = () => (
  <Link href="/docs/getting-started" className={buttonVariants({ variant: "muted" })}>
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
      <Text tag="h2" variant="displayXL" className="font-display tracking-tight text-white">
        Join the waitlist
      </Text>
      <Text tag="p" variant="textBase" className="text-base-400 mt-4">
        Dataembed is invite-only for now. Leave your email and we&apos;ll write once you&apos;re in;
        then {firstData()}.
      </Text>
      <WaitlistCta className="mt-8 max-w-md justify-start" />
      <div className="mt-4 flex">
        <DocsLink />
      </div>
    </>
  ) : (
    <>
      <Text tag="h2" variant="displayXL" className="font-display tracking-tight text-white">
        Start with a workspace, keep your data
      </Text>
      <Text tag="p" variant="textBase" className="text-base-400 mt-4">
        Create a workspace, then {firstData()}. Turn on plugins and hand your agent a key when
        you&apos;re ready.
      </Text>
      <div className="mt-8 flex w-full flex-wrap items-center gap-2">
        <Link href="/auth/register" className={buttonVariants({ variant: "alternative" })}>
          Create your workspace
        </Link>
        <DocsLink />
      </div>
    </>
  );

export const GetStarted = () => (
  <MarketingSection stripes="accent" className="overflow-hidden pb-36">
    <div className="relative max-w-2xl text-balance">
      <AtRequestTime>{Closing}</AtRequestTime>
    </div>
  </MarketingSection>
);
