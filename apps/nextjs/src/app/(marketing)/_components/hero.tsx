import React from "react";

import { Button } from "./button";
import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

export const Hero = () => {
  return (
    <section>
      <Wrapper variant="standard" className="relative pt-32 pb-12">
        {/* Top Right Plus */}
        <Cross className="-top-[0.6rem] -right-[0.65rem] z-51" />
        {/* Top left Plus */}
        <Cross className="-top-[0.6rem] -left-[0.65rem] z-51" />
        <StripesBG
          variant="base"
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-24 border-t p-20"
        />
        <div className="relative text-center text-balance">
          <Text
            tag="h1"
            variant="displayXL"
            className="font-display tracking-tight text-white"
          >
            Because you're too smart for slow, Fake-Sounding AI
          </Text>
          <Text
            tag="p"
            variant="textBase"
            className="text-base-400 mx-auto mt-4 max-w-xl"
          >
            Runs on brain-melting math you’ll never have to touch. Built for
            devs who ship, not just talk.
          </Text>
          <div className="mt-8 flex w-full flex-wrap items-center justify-center gap-2">
            <Button href="#_" isLink={true} size="xs" variant="alternative">
              Get started
            </Button>
            <Button size="xs" variant="muted" isLink={true} href="#_">
              Read the docs
            </Button>
          </div>
        </div>
        <div className="relative">
          <div className="absolute inset-0 mx-auto max-w-2xl animate-pulse bg-white/30 blur"></div>
          <div className="shadow-dimensional bg-base-900 relative mx-auto mt-8 max-w-2xl rounded-lg p-2 text-gray-900">
            <textarea
              id="message"
              name="message"
              rows={4}
              placeholder="Type something... or don’t. I’m not your boss."
              className="placeholder-base-400 scrollbar-hide block w-full resize-none rounded-md border border-transparent bg-transparent px-4 py-2 align-middle font-mono text-sm leading-tight text-white transition duration-300 ease-in-out focus:z-10 focus:border-transparent focus:ring-0 focus:outline-none"
            ></textarea>
            <div className="grid grid-cols-1 gap-1 md:flex md:items-center">
              <Button size="xs" variant="muted" className="w-full md:w-fit">
                Say something smart
              </Button>
              <Button size="xs" variant="muted" className="w-full md:w-fit">
                Try to be funny
              </Button>
              <Button size="xs" variant="muted" className="w-full md:w-fit">
                Fake a meeting
              </Button>
            </div>
          </div>
        </div>
      </Wrapper>
    </section>
  );
};
