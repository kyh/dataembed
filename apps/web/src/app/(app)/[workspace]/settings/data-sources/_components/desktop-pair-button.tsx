"use client";

import { useState } from "react";
import { LaptopIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";

import type { DesktopBridgeState } from "@/lib/desktop-bridge";
import { desktopBridge } from "@/lib/desktop-bridge";

const outcomeOf = (state: DesktopBridgeState | null) => {
  if (state === null) {
    return "This version of the Mac app can't run a bridge: update it, or use pnpm bridge.";
  }

  return state.status === "error" ? state.message : "This Mac app now relays it while it's open.";
};

/**
 * In the Mac app, pairs the app itself with `code`: it relays while it's open. Nothing in a
 * browser tab. Shown only once the dialog opens, so never in the server's render.
 */
export const DesktopPairButton = ({ code }: { code: string }) => {
  const bridge = desktopBridge();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (bridge === null) {
    return null;
  }

  const pair = async () => {
    setPending(true);
    const offered = await bridge.bridgeState();
    setMessage(outcomeOf(offered === null ? null : await bridge.pairBridge(code)));
    setPending(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" loading={pending} onClick={pair}>
        <LaptopIcon />
        Run it in this Mac app
      </Button>
      {message === null ? null : <span className="text-xs text-muted-foreground">{message}</span>}
    </div>
  );
};
