import React from "react";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const features = [
  {
    bgClass: "bg-accent-horizontal-stripes",
    title: "Lorem ipsum dolor sit amet",
    description:
      "Consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
  },
  {
    bgClass: "bg-base-horizontal-stripes",
    title: "Ut enim ad minim veniam quis",
    description:
      "Nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat duis aute irure dolor.",
  },
  {
    bgClass: "bg-light-horizontal-stripes",
    title: "In reprehenderit in voluptate",
    description:
      "Velit esse cillum dolore eu fugiat nulla pariatur excepteur sint occaecat cupidatat.",
  },
  {
    bgClass: "bg-meshPurple",
    title: "Non proident sunt in culpa",
    description:
      "Qui officia deserunt mollit anim id est laborum sed ut perspiciatis unde omnis iste natus error.",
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
            Lorem ipsum dolor sit amet consectetur adipiscing elit sed do
            eiusmod
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Ut enim ad minim veniam quis nostrud exercitation ullamco laboris
            nisi ut aliquip ex ea commodo consequat duis aute irure dolor in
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
