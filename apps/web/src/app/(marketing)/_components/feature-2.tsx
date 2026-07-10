import React from "react";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const examples = [
  {
    query: "AI startups in San Francisco with Series A funding",
    description:
      "Criteria: headquartered in San Francisco, raised a Series A. Columns: company, funding amount, lead investor, website.",
  },
  {
    query: "Project management tools built for remote teams",
    description:
      "Criteria: project management product, designed for distributed teams. Columns: pricing, platforms, standout features.",
  },
  {
    query: "Recent research papers on machine learning in healthcare",
    description:
      "Criteria: peer-reviewed, applies ML to a clinical problem. Columns: title, authors, venue, publication date.",
  },
];

export const Feature2 = () => {
  return (
    <section>
      <Wrapper variant="standard" className="border-base-800 relative border-t pt-24 pb-8 lg:pt-32">
        {/* Top Right Plus */}
        <Cross className="-top-[0.6rem] -right-[0.65rem]" />
        {/* Top left Plus */}
        <Cross className="-top-[0.6rem] -left-[0.65rem]" />
        <StripesBG
          variant="base"
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/4 border-t"
        />
        <div className="relative max-w-2xl text-balance">
          <Text tag="h2" variant="displayMD" className="font-display text-white">
            Queries that become websets
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Every query is planned into verifiable criteria and enrichment columns before the search
            starts. Here's what that looks like.
          </Text>
        </div>
        <div className="relative mt-12 flex flex-col gap-4">
          {examples.map((example) => (
            <div key={example.query} className="bg-base-900 border-b border-white p-4">
              <Text tag="h3" variant="textBase" className="text-white">
                "{example.query}"
              </Text>
              <Text tag="p" variant="textXS" className="text-base-400 mt-2 text-balance">
                {example.description}
              </Text>
            </div>
          ))}
        </div>
      </Wrapper>
    </section>
  );
};
