import Link from "next/link";
import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";
import { sampleAvailable } from "@repo/service/sample/sample-database";
import { buttonVariants } from "@repo/ui/components/button";

import { WaitlistForm } from "@/components/waitlist/waitlist-form";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

const DocsLink = () => (
  <Link href="/docs/getting-started" className={buttonVariants({ variant: "muted" })}>
    Getting started
  </Link>
);

const FIRST_DATA = sampleAvailable()
  ? "connect your Postgres or start on the sample database"
  : "connect your Postgres";

/** The closing call to action: the waitlist while sign-up is invite-only, else sign-up. */
export const GetStarted = () => (
  <MarketingSection className="pb-24">
    <div className="relative mx-auto max-w-xl text-center text-balance">
      {SIGN_UP_GATE.kind === "invite-only" ? (
        <>
          <Text tag="h2" variant="displayMD" className="font-display text-white">
            Join the waitlist
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Dataembed is invite-only for now. Leave your email and we&apos;ll write once you&apos;re
            in; then {FIRST_DATA}.
          </Text>
          <WaitlistForm variant="alternative" className="mx-auto mt-8 max-w-md text-left" />
          <div className="mt-4 flex justify-center">
            <DocsLink />
          </div>
        </>
      ) : (
        <>
          <Text tag="h2" variant="displayMD" className="font-display text-white">
            Start with a workspace, keep your data
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Create a workspace, then {FIRST_DATA}. Turn on plugins and hand your agent a key when
            you&apos;re ready.
          </Text>
          <div className="mt-8 flex flex-wrap justify-center gap-2">
            <Link href="/auth/register" className={buttonVariants({ variant: "alternative" })}>
              Create your workspace
            </Link>
            <DocsLink />
          </div>
        </>
      )}
    </div>
  </MarketingSection>
);
