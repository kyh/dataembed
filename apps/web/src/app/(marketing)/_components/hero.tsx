"use client";

import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { authClient } from "@/auth/auth-client";

import { Cross } from "./cross";
import { ProductPreview } from "./product-preview";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const PILLARS = ["Your Postgres", "Your fields", "Your agent", "Your plugins"];

export const Hero = () => {
  const { data: session } = authClient.useSession();

  return (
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
            Records stay in your own Postgres. Every object, field and view is yours to shape. AI
            columns show their sources, the copilot asks before it writes — or bring your own agent
            over MCP. Features ship as plugins on the same API.
          </Text>
          <div className="mt-8 flex w-full flex-wrap items-center justify-center gap-2">
            <Button
              variant="alternative"
              render={<Link href={session ? "/home" : "/auth/register"} />}
              nativeButton={false}
            >
              {session ? "Open your workspace" : "Get started"}
            </Button>
            <Button variant="muted" render={<Link href="/docs" />} nativeButton={false}>
              Read the docs
            </Button>
          </div>
        </div>
        <div className="relative mt-14">
          <ProductPreview />
        </div>
      </Wrapper>
    </section>
  );
};
