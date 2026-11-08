"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { FrameBody, FrameNavigateTarget } from "@repo/contract/plugin/frame-bridge";
import { FRAME_SANDBOX, frameDocument } from "@repo/contract/plugin/frame-bridge";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import { recordHref } from "@repo/contract/record/record-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useHost } from "@repo/plugin-sdk/app";
import { toast } from "@repo/ui/components/sonner";

import type { FrameConnection, FrameContextMessage } from "./frame-bridge-host";
import { frameConnection } from "./frame-bridge-host";

const INITIAL_HEIGHT = 160;
const MAX_HEIGHT = 2000;

/** The app's theme variables a frame gets, so it can look like the app in light and dark. */
export const THEME_TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
  "radius",
] as const;

/** The theme's tokens as the page has them now (none it lacks). */
export const themeTokensOf = (style: Pick<CSSStyleDeclaration, "getPropertyValue">) =>
  Object.fromEntries(
    THEME_TOKENS.flatMap((name) => {
      const value = style.getPropertyValue(`--${name}`).trim();
      return value === "" ? [] : [[name, value]];
    }),
  );

const contextMessageOf = (context: SpecContext | null): FrameContextMessage => ({
  context: { ...context },
  themeTokens: themeTokensOf(getComputedStyle(document.documentElement)),
  type: "context",
});

const hrefOf = (workspace: string, to: FrameNavigateTarget): `/${string}` => {
  if ("recordId" in to) {
    return recordHref(workspace, to.object, to.recordId);
  }
  const objects = objectHref(workspace, to.object);
  return to.view === undefined ? objects : `${objects}?view=${encodeURIComponent(to.view)}`;
};

const clampHeight = (height: number) => Math.min(Math.ceil(height), MAX_HEIGHT);

/**
 * A workspace plugin's frame panel: its HTML in a sandboxed iframe (scripts only: an opaque
 * origin, no cookies, storage or fetches), reaching the app only through the bridge, whose calls
 * run as the viewer. `context` is the record page it shows on (null on any other page).
 */
export const FramePanel = ({
  body,
  context,
  title,
}: {
  body: FrameBody;
  context: SpecContext | null;
  title: string;
}) => {
  const host = useHost();
  const queryClient = useQueryClient();
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  const connection = useRef<FrameConnection | null>(null);
  const latestContext = useRef(context);
  const { calls } = body;

  // Stable while the frame is: a new callback would close the bridge, and the document already
  // loaded wouldn't connect again.
  const attach = useCallback(
    (iframe: HTMLIFrameElement) => {
      const current = frameConnection(
        {
          calls,
          navigate: (to) => host.navigate(hrefOf(host.slug, to)),
          openRecord: (object, recordId) => host.navigate(recordHref(host.slug, object, recordId)),
          queryClient,
          resize: (next) => setHeight(clampHeight(next)),
          toast: (message, tone) => toast[tone](message),
          workspace: host.slug,
        },
        () => contextMessageOf(latestContext.current),
      );
      connection.current = current;
      const onLoad = () => current.loaded(iframe.contentWindow);
      iframe.addEventListener("load", onLoad);
      return () => {
        iframe.removeEventListener("load", onLoad);
        current.close();
        connection.current = null;
      };
    },
    [calls, host, queryClient],
  );

  useEffect(() => {
    latestContext.current = context;
    const send = () => connection.current?.post(contextMessageOf(context));
    send();
    // The theme switches by the root element's class (and its inline style).
    const theme = new MutationObserver(send);
    theme.observe(document.documentElement, { attributeFilter: ["class", "style"] });
    return () => theme.disconnect();
  }, [context]);

  return (
    <iframe
      key={body.html}
      ref={attach}
      title={title}
      sandbox={FRAME_SANDBOX}
      srcDoc={frameDocument(body.html)}
      referrerPolicy="no-referrer"
      className="block w-full border-0 bg-transparent"
      style={{ height }}
    />
  );
};
