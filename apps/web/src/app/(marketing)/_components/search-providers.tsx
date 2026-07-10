import React from "react";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const providers = [
  {
    name: "Exa",
    description: "Neural search tuned for finding entities, not just pages.",
  },
  {
    name: "Parallel",
    description: "A search API built for AI agents and deep research.",
  },
  {
    name: "Firecrawl",
    description: "Web search with clean, structured page content.",
  },
  {
    name: "AI Gateway",
    description: "Search-grounded models via the Vercel AI Gateway.",
  },
];

export const SearchProviders = () => {
  return (
    <Wrapper variant="paddinglessDesktop" className="border-base-800 relative border-t">
      {/* Top Right Plus */}
      <Cross className="-top-[0.7rem] -right-[0.65rem]" />
      {/* Top left Plus */}
      <Cross className="-top-[0.7rem] -left-[0.65rem]" />
      <StripesBG
        aria-hidden="true"
        variant="base"
        direction="horizontal"
        className="lg:border-base-800 absolute inset-0 -mx-px mt-auto lg:ml-auto lg:w-1/2 lg:border-l"
      />

      <div className="relative grid grid-cols-1 items-center lg:grid-cols-2">
        <div className="p-8 text-balance">
          <Text tag="h2" variant="displayMD" className="font-display max-w-md text-white">
            One query, every search provider
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4 max-w-md">
            Each search fans out across multiple providers in parallel, and the ranked results merge
            with reciprocal rank fusion — so no single index limits what you find.
          </Text>

          <Button
            variant="accent"
            className="mt-8 w-fit"
            render={<Link href="/docs/search-providers" />}
            nativeButton={false}
          >
            How the fan-out works
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-4 p-8 sm:grid-cols-2">
          {providers.map((provider) => (
            <div
              key={provider.name}
              className="bg-base-900 border-base-800 flex flex-col gap-2 border p-6"
            >
              <Text tag="h3" variant="textBase" className="font-medium text-white">
                {provider.name}
              </Text>
              <Text tag="p" variant="textSM" className="text-base-400">
                {provider.description}
              </Text>
            </div>
          ))}
        </div>
      </div>
    </Wrapper>
  );
};
