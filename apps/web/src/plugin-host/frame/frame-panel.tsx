"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { agentToolAt, callTitle } from "@repo/contract/agent-catalog";
import type { FrameBody, FrameNavigateTarget } from "@repo/contract/plugin/frame-bridge";
import { FRAME_SANDBOX, frameDocument } from "@repo/contract/plugin/frame-bridge";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { objectHref, recordHref, viewHref } from "@repo/contract/workspace/workspace-paths";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/lib/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SyntheticEvent } from "react";

import { procedureUtilsAt } from "#/orpc/client.ts";

import type { FrameContextMessage } from "./frame-bridge-host.ts";
import { frameConnection } from "./frame-bridge-host.ts";

const INITIAL_HEIGHT = 160;
const MAX_HEIGHT = 2000;

const THEME_TOKENS = [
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
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
] as const;

const PROPERTY_TOKENS = ["color-scheme"] as const;

const themeTokensOf = (style: Pick<CSSStyleDeclaration, "getPropertyValue">) =>
  Object.fromEntries(
    [
      ...THEME_TOKENS.map((name) => [name, `--${name}`] as const),
      ...PROPERTY_TOKENS.map((name) => [name, name] as const),
    ].flatMap(([name, property]) => {
      const value = style.getPropertyValue(property).trim();

      return value === "" ? [] : [[name, value]];
    }),
  );

const contextMessageOf = (context: SpecContext | null) =>
  ({
    context: { ...context },
    themeTokens: themeTokensOf(getComputedStyle(document.documentElement)),
    type: "context",
  }) satisfies FrameContextMessage;

const hrefOf = (workspace: string, to: FrameNavigateTarget) => {
  if ("recordId" in to) {
    return recordHref(workspace, to.object, to.recordId);
  }

  return to.view === undefined
    ? objectHref(workspace, to.object)
    : viewHref(workspace, to.object, to.view);
};

const clampHeight = (height: number) => Math.min(Math.ceil(height), MAX_HEIGHT);

const callShown = (call: string, input: JsonObject) => {
  const tool = agentToolAt(call);

  return tool === undefined ? call : callTitle(tool, input);
};

const confirmWrite = async (
  title: string,
  call: string,
  input: JsonObject,
  signal: AbortSignal,
) => {
  if (signal.aborted) {
    return false;
  }

  const dialog = alertDialog.open(`Let ${title} make this change?`, {
    action: { label: "Allow", variant: "destructive" },
    description: `${callShown(call, input)}. It may overwrite what's stored; undo it from the activity log.`,
  });

  signal.addEventListener("abort", dialog.close, { once: true });
  const outcome = await dialog.outcome;
  signal.removeEventListener("abort", dialog.close);

  return outcome === "confirmed";
};

const FrameDocument = ({
  calls,
  context,
  html,
  title,
}: {
  calls: FrameBody["calls"];
  context: SpecContext | null;
  html: string;
  title: string;
}) => {
  const host = useHost();
  const queryClient = useQueryClient();
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  const [stopped, setStopped] = useState(false);
  const declared = useRef(calls);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // oxlint-disable-next-line react/hook-use-state -- made once for the document's life: nothing sets it
  const [connection] = useState(frameConnection);
  const srcDoc = useMemo(() => frameDocument(html, connection.nonce), [connection, html]);
  const object = context?.object;
  const recordId = context?.recordId;

  const confirm = useEffectEvent(
    async (call: string, input: JsonObject, signal: AbortSignal) =>
      await confirmWrite(title, call, input, signal),
  );

  const contextMessage = useEffectEvent(() => contextMessageOf(context));

  const hydrated = useIsHydrated();

  const onLoad = (event: SyntheticEvent<HTMLIFrameElement>) => {
    if (connection.loaded(event.currentTarget.contentWindow) === "navigated") {
      console.warn(`[plugins] ${title}'s frame loaded another page, so it was stopped`);
      setStopped(true);
    }
  };

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the bridge's MessagePort and a MutationObserver on the root element: the frame is told the record it sits on and the theme again when either changes (the theme switches by the root's class and inline style)
  useEffect(() => {
    const now = object === undefined || recordId === undefined ? null : { object, recordId };

    const send = () => {
      connection.post(contextMessageOf(now));
    };

    send();
    const theme = new MutationObserver(send);
    theme.observe(document.documentElement, { attributeFilter: ["class", "style"] });

    return () => {
      theme.disconnect();
    };
  }, [connection, object, recordId]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- answering the frame while the page shows it, which hiding the page (Suspense, an Activity) stops; at commit, since the frame's document can connect before passive effects run
  useLayoutEffect(
    () =>
      connection.serve({
        calls: declared.current,
        confirm: async (call, input, signal) => await confirm(call, input, signal),
        context: () => contextMessage(),
        frame: () => iframeRef.current?.contentWindow ?? null,
        navigate: (to) => {
          host.navigate(hrefOf(host.slug, to));
        },
        procedures: procedureUtilsAt,
        queryClient,
        resize: (next) => {
          setHeight(clampHeight(next));
        },
        toast: (message, tone) => {
          toast[tone](message);
        },
        viewerActing: () =>
          navigator.userActivation.isActive && document.activeElement === iframeRef.current,
        workspace: host.slug,
      }),
    [connection, host, queryClient],
  );

  if (stopped) {
    return (
      <output className="block rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
        {title} stopped: it tried to load another page.
      </output>
    );
  }

  if (!hydrated) {
    return <div className="w-full" style={{ height }} />;
  }

  return (
    <iframe
      ref={iframeRef}
      title={title}
      sandbox={FRAME_SANDBOX}
      allow=""
      srcDoc={srcDoc}
      onLoad={onLoad}
      referrerPolicy="no-referrer"
      className="block w-full border-0 bg-transparent"
      style={{ height }}
    />
  );
};

/**
 * The sandbox keeps cookies, storage and DOM from the frame and its policy refuses fetches, but it
 * can still navigate itself carrying whatever its calls answered. So it writes or navigates only
 * while the viewer is using it, an overwrite asks first, and a frame that loads another page stops.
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
  const { slug } = useHost();
  const { calls, html } = body;
  const frameKey = useMemo(() => JSON.stringify([slug, html, calls]), [calls, html, slug]);

  return <FrameDocument key={frameKey} calls={calls} context={context} html={html} title={title} />;
};
