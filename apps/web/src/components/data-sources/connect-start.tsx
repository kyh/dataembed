"use client";

import { useState } from "react";

import { ConnectChoice, useOpenConnectedSource } from "./connect-choice.tsx";
import { ConnectSourceDialog } from "./connect-source-dialog.tsx";

/** Home before there is any data: the first step, connecting some. Picking a view follows. */
export const ConnectStart = () => {
  const [connecting, setConnecting] = useState(false);
  const openConnected = useOpenConnectedSource();

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-7 px-4 py-10 md:px-8 md:py-16">
      <div>
        <h1 className="text-xl leading-7 font-[600] tracking-[-0.025em]">Connect your data</h1>
        <p className="mt-0.5 text-(length:--ui-text) text-muted-foreground">
          Then pick how you want to see it.
        </p>
      </div>
      <ConnectChoice
        onConnect={() => {
          setConnecting(true);
        }}
      />
      <ConnectSourceDialog
        open={connecting}
        onOpenChange={setConnecting}
        onConnected={(source) => {
          void openConnected(source);
        }}
      />
    </div>
  );
};
