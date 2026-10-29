import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";

import { MarketingSection } from "./marketing-section";
import { Text } from "./text";

/** The closing call to action. */
export const GetStarted = () => (
  <MarketingSection className="pb-24">
    <div className="relative mx-auto max-w-xl text-center text-balance">
      <Text tag="h2" variant="displayMD" className="font-display text-white">
        Start with a workspace, keep your data
      </Text>
      <Text tag="p" variant="textBase" className="text-base-500 mt-4">
        Sign up and People, Companies and Deals are ready on a managed Postgres. Connect your own
        database, turn on plugins and hand your agent a key when you&apos;re ready.
      </Text>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        <Link href="/auth/register" className={buttonVariants({ variant: "alternative" })}>
          Create your workspace
        </Link>
        <Link href="/docs/getting-started" className={buttonVariants({ variant: "muted" })}>
          Getting started
        </Link>
      </div>
    </div>
  </MarketingSection>
);
