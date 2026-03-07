"use client";

import React, { useCallback, useRef } from "react";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

export const Feature2 = () => {
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const currentContextRef = useRef<AudioContext | null>(null);

  const playWithRealPitch = useCallback(async (src: string, semitones = 0) => {
    // Stop any current playback
    if (currentSourceRef.current) {
      currentSourceRef.current.stop();
    }
    if (currentContextRef.current) {
      currentContextRef.current.close();
    }

    // Create new AudioContext
    const context = new (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext
    )();
    currentContextRef.current = context;

    try {
      // Load and decode the audio file
      const response = await fetch(src);
      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await context.decodeAudioData(arrayBuffer);

      // Create a buffer source and apply pitch shift via playbackRate
      const source = context.createBufferSource();
      source.buffer = audioBuffer;
      const ratio = Math.pow(2, semitones / 12); // convert semitones to playbackRate
      source.playbackRate.value = ratio;

      // Connect and play
      source.connect(context.destination);
      source.start(0);
      currentSourceRef.current = source;
    } catch (err) {
      console.error("Audio playback failed:", err);
    }
  }, []);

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
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/4 border-t"
        />
        <div className="relative max-w-2xl text-balance">
          <Text
            tag="h2"
            variant="displayMD"
            className="font-display text-white"
          >
            Search examples that work
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            See how easy it is to find and extract structured data from the web
            using natural language queries.
          </Text>
        </div>
        <div className="relative mt-12 flex flex-col gap-4">
          {/* Company Search */}
          <div className="bg-base-900 border-b border-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <Text tag="h3" variant="textBase" className="text-white">
                  "AI startups in San Francisco with Series A funding"
                </Text>
                <Text
                  tag="p"
                  variant="textXS"
                  className="text-base-400 mt-2 text-balance"
                >
                  Returns structured data with company names, funding amounts,
                  and contact information in CSV format.
                </Text>
              </div>
            </div>
          </div>

          {/* Product Search */}
          <div className="bg-base-900 border-b border-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <Text tag="h3" variant="textBase" className="text-white">
                  "Best project management tools for remote teams"
                </Text>
                <Text
                  tag="p"
                  variant="textXS"
                  className="text-base-400 mt-2 text-balance"
                >
                  Finds and compares tools with pricing, features, and user
                  reviews from across the web.
                </Text>
              </div>
            </div>
          </div>

          {/* Research Query */}
          <div className="bg-base-900 border-b border-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <Text tag="h3" variant="textBase" className="text-white">
                  "Latest research papers on machine learning in healthcare"
                </Text>
                <Text
                  tag="p"
                  variant="textXS"
                  className="text-base-400 mt-2 text-balance"
                >
                  Extracts paper titles, authors, abstracts, and publication
                  dates from academic databases and journals.
                </Text>
              </div>
            </div>
          </div>
        </div>
      </Wrapper>
    </section>
  );
};
