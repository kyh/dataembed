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
    const context = new (window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext)();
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
            Lorem ipsum dolor sit amet
          </Text>
          <Text tag="p" variant="textBase" className="text-base-500 mt-4">
            Ut enim ad minim veniam quis nostrud exercitation ullamco laboris
            nisi ut aliquip ex
          </Text>
        </div>
        <div className="relative mt-12 flex flex-col gap-4">
          {/* Normal */}
          <div className="bg-base-900 border-b border-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <Text tag="h3" variant="textBase" className="text-white">
                  Lorem ipsum
                </Text>
                <Text
                  tag="p"
                  variant="textXS"
                  className="text-base-400 mt-2 text-balance"
                >
                  Dolor sit amet consectetur adipiscing elit sed do eiusmod
                  tempor incididunt ut labore et dolore magna aliqua.
                </Text>
              </div>
            </div>
          </div>

          {/* Chipmunk */}
          <div className="bg-base-900 border-b border-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <Text tag="h3" variant="textBase" className="text-white">
                  Ut enim ad
                </Text>
                <Text
                  tag="p"
                  variant="textXS"
                  className="text-base-400 mt-2 text-balance"
                >
                  Minim veniam quis nostrud exercitation ullamco laboris nisi ut
                  aliquip ex ea commodo consequat duis aute irure dolor.
                </Text>
              </div>
            </div>
          </div>

          {/* Deep */}
          <div className="bg-base-900 border-b border-white p-4">
            <div className="flex items-center justify-between">
              <div>
                <Text tag="h3" variant="textBase" className="text-white">
                  Reprehenderit
                </Text>
                <Text
                  tag="p"
                  variant="textXS"
                  className="text-base-400 mt-2 text-balance"
                >
                  In voluptate velit esse cillum dolore eu fugiat nulla pariatur
                  excepteur sint occaecat cupidatat non proident.
                </Text>
              </div>
            </div>
          </div>
        </div>
      </Wrapper>
    </section>
  );
};
