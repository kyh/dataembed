import React from "react";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const features = [
  {
    bgClass: "bg-accent-horizontal-stripes",
    title: "Poop Mode (aka Smelly Chaos)",
    description:
      "Blow things up without consequences. Simulate everything, send nothing.",
  },
  {
    bgClass: "bg-base-horizontal-stripes",
    title: "Webhooks That Actually Work",
    description:
      "We ping your server the second something happens — delivery, open, click, bounce, interpretive dance.",
  },
  {
    bgClass: "bg-light-horizontal-stripes",
    title: "Blink-and-yo'll-miss-it speed",
    description: "Responds faster than you can regret your last input. ",
  },
  {
    bgClass: "bg-meshPurple",
    title: "Doesn't butcher your address",
    description:
      'From "4B Elm St." to international phone numbers, it nails the details like it\'s been stalking your mailbox.',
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
            Actually understands you in real time, no awkward pauses, no blank
            stares
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            It doesn’t just keep up — it dominates. Complex addresses? Weird
            phone numbers? Random acronyms no one should be saying out loud? All
            handled without flinching. You talk, it listens, and responds like
            it actually paid attention.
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
