"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { FrameBody, FrameNavigateTarget } from "@repo/contract/plugin/frame-bridge";
import { FRAME_SANDBOX, frameDocument } from "@repo/contract/plugin/frame-bridge";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import { recordHref } from "@repo/contract/record/record-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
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

/** Asks the viewer whether the panel `title` may make a write that may overwrite what's stored. */
const confirmWrite = (title: string, call: string) => {
  const answer = Promise.withResolvers<boolean>();
  alertDialog.open(`Let ${title} make this change?`, {
    action: { label: "Allow", onClick: () => answer.resolve(true), variant: "destructive" },
    cancel: { onClick: () => answer.resolve(false) },
    description: `It asks to run ${call}, which may overwrite what's stored. Undo it from the activity log.`,
  });
  return answer.promise;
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
  // As of loading: a later render's equal list mustn't reopen the bridge, since the loaded
  // document never connects again. A different list remounts this (FramePanel's key).
  const declared = useRef(calls);
  const connection = useRef<FrameConnection | null>(null);
  const latestContext = useRef(context);
  const object = context?.object;
  const recordId = context?.recordId;

  const attach = useCallback(
    (iframe: HTMLIFrameElement) => {
      // Focus moves into the iframe when the viewer clicks or tabs into it; the page only sees
      // the element focused, or its own window blurred with the iframe active.
      let interacted = false;
      const onFocus = () => {
        interacted = true;
      };
      const onBlur = () => {
        if (document.activeElement === iframe) {
          interacted = true;
        }
      };
      const current = frameConnection(
        {
          calls: declared.current,
          confirm: (call) => confirmWrite(title, call),
          interacted: () => interacted,
          navigate: (to) => host.navigate(hrefOf(host.slug, to)),
          openRecord: (target, id) => host.navigate(recordHref(host.slug, target, id)),
          queryClient,
          resize: (next) => setHeight(clampHeight(next)),
          toast: (message, tone) => toast[tone](message),
          workspace: host.slug,
        },
        () => contextMessageOf(latestContext.current),
        () => {
          console.warn(`[plugins] ${title}'s frame loaded another page, so it was stopped`);
          setStopped(true);
        },
      );
      connection.current = current;
      const onLoad = () => current.loaded(iframe.contentWindow);
      iframe.addEventListener("load", onLoad);
      iframe.addEventListener("focus", onFocus);
      window.addEventListener("blur", onBlur);
      return () => {
        iframe.removeEventListener("load", onLoad);
        iframe.removeEventListener("focus", onFocus);
        window.removeEventListener("blur", onBlur);
        current.close();
        connection.current = null;
      };
    },
    [host, queryClient, title],
  );

  useEffect(() => {
    const now = object === undefined || recordId === undefined ? null : { object, recordId };
    latestContext.current = now;
    const send = () => connection.current?.post(contextMessageOf(now));
    send();
    // The theme switches by the root element's class (and its inline style).
    const theme = new MutationObserver(send);
    theme.observe(document.documentElement, { attributeFilter: ["class", "style"] });
    return () => theme.disconnect();
  }, [object, recordId]);

  if (stopped) {
    return (
      <output className="block rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
        {title} stopped: it tried to load another page.
      </output>
    );
  }
  return (
    <iframe
      ref={attach}
      title={title}
      sandbox={FRAME_SANDBOX}
      allow=""
      srcDoc={frameDocument(html)}
      referrerPolicy="no-referrer"
      className="block w-full border-0 bg-transparent"
      style={{ height }}
    />
  );
};

/**
 * A workspace plugin's frame panel: its HTML in a sandboxed iframe, reaching the app only through
 * the bridge, whose calls run as the viewer. The sandbox keeps the app's cookies, storage and DOM
 * from it and its policy refuses fetches, but it can navigate itself, taking along whatever its
 * calls answered: its HTML is trusted code. So a write that may overwrite data asks the viewer
 * first, the frame takes them elsewhere only once they've used it, and a frame that loads another
 * page is stopped. `context` is the record page it shows on (null on any other page).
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
  // The document and the calls it may make go together: a change to either loads it anew.
  const frameKey = JSON.stringify([body.html, body.calls]);
  return (
    <FrameDocument
      key={frameKey}
      calls={body.calls}
      context={context}
      html={body.html}
      title={title}
    />
  );
};
