import React from "react";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const features = [
  {
    bgClass: "bg-accent-horizontal-stripes",
    title: "Natural Language Queries",
    description:
      "Search the web using plain English. Ask complex questions and get structured data back instantly.",
  },
  {
    bgClass: "bg-base-horizontal-stripes",
    title: "Structured Data Export",
    description:
      "Export your search results to CSV, JSON, or integrate directly with your applications via API.",
  },
  {
    bgClass: "bg-light-horizontal-stripes",
    title: "Real-time Web Search",
    description:
      "Access the most current information from across the web with our powerful search infrastructure.",
  },
  {
    bgClass: "bg-meshPurple",
    title: "Open Source & Self-hosted",
    description:
      "Full control over your data and infrastructure. Deploy on your own servers or use our cloud service.",
  },
];

export const Feature1 = () => {
  return (
    <section>
      <Wrapper
        variant="standard"
        className="border-base-800 relative border-t pt-24 pb-8 lg:pt-32"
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
          <Text
            tag="h2"
            variant="displayMD"
            className="font-display text-white"
          >
            Powerful web search made simple
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Transform how you search and extract data from the web with our
            open source alternative to Exa Websets. No more manual data collection.
          </Text>
        </div>
        <div className="relative mt-12 grid grid-cols-1 gap-px md:grid-cols-2 lg:grid-cols-4">
          {features.map((feature, index) => (
            <div key={index} className="flex h-full flex-col justify-between">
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
