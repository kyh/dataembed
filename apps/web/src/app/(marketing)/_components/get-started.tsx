import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

/** The closing call to action. */
export const GetStarted = () => (
  <section>
    <Wrapper variant="standard" className="border-base-800 relative border-t pt-24 pb-24 lg:pt-32">
      <Cross className="-top-[0.6rem] -right-[0.65rem]" />
      <Cross className="-top-[0.6rem] -left-[0.65rem]" />
      <StripesBG
        variant="base"
        className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/5 border-t"
      />
      <div className="relative mx-auto max-w-xl text-center text-balance">
        <Text tag="h2" variant="displayMD" className="font-display text-white">
          Start with a workspace, keep your data
        </Text>
        <Text tag="p" variant="textBase" className="text-base-500 mt-4">
          Sign up and People, Companies and Deals are ready on a managed Postgres. Connect your own
          database, turn on plugins and hand your agent a key when you&apos;re ready.
        </Text>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <Button
            variant="alternative"
            render={<Link href="/auth/register" />}
            nativeButton={false}
          >
            Create your workspace
          </Button>
          <Button
            variant="muted"
            render={<Link href="/docs/getting-started" />}
            nativeButton={false}
          >
            Getting started
          </Button>
        </div>
      </div>
    </Wrapper>
  </section>
);
