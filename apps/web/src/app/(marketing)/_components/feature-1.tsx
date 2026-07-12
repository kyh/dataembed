import React from "react";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const features = [
  {
    bgClass: "bg-accent-horizontal-stripes",
    title: "Plan from plain English",
    description:
      "Describe a webset in natural language. An agent turns it into verifiable criteria and enrichment columns before it searches.",
  },
  {
    bgClass: "bg-base-horizontal-stripes",
    title: "Verified with cited evidence",
    description:
      "Each candidate page is visited and checked against your criteria. Every claim links back to the evidence that supports it.",
  },
  {
    bgClass: "bg-light-horizontal-stripes",
    title: "Live results, easy export",
    description:
      "Rows stream into the data grid as they're verified. Export the finished webset as CSV or JSON.",
  },
  {
    bgClass: "bg-meshPurple",
    title: "Open source & self-hosted",
    description:
      "Full control over your data and infrastructure. Deploy on your own servers or use the hosted version.",
  },
];

export const Feature1 = () => {
  return (
    <section>
      <Wrapper
        id="features"
        variant="standard"
        className="border-base-800 relative scroll-mt-24 border-t pt-24 pb-8 lg:pt-32"
      >
        {/* Top Right Plus */}
        <Cross className="-top-[0.6rem] -right-[0.65rem]" />
        {/* Top left Plus */}
        <Cross className="-top-[0.6rem] -left-[0.65rem]" />
        <StripesBG
          variant="base"
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/5 border-t"
        />
        <div className="relative mx-auto max-w-2xl text-center text-balance">
          <Text tag="h2" variant="displayMD" className="font-display text-white">
            From plain English to structured data
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Dataembed turns a description of what you want into a verified, structured dataset. The
            open source alternative to Exa Websets.
          </Text>
        </div>
        <div className="relative mt-12 grid grid-cols-1 gap-px md:grid-cols-2 lg:grid-cols-4">
          {features.map((feature) => (
            <div key={feature.title} className="flex h-full flex-col justify-between">
              <div className={`aspect-12/8 ${feature.bgClass}`} />
              <div className="bg-base-900 h-full p-4 pb-24">
                <Text tag="h3" variant="textBase" className="text-white">
                  {feature.title}
                </Text>
                <Text tag="p" variant="textSM" className="text-base-400 mt-2">
                  {feature.description}
                </Text>
              </div>
            </div>
          ))}
        </div>
      </Wrapper>
    </section>
  );
};
