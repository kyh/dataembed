"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { useQueryClient } from "@tanstack/react-query";

import { agentToolNamed, callTitle, toolNameOf } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { FrameBody, FrameNavigateTarget } from "@repo/contract/plugin/frame-bridge";
import { FRAME_SANDBOX, frameDocument, procedurePathOf } from "@repo/contract/plugin/frame-bridge";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import { recordHref } from "@repo/contract/record/record-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";
import { useRecordPeek } from "@/components/record/use-record-peek";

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

/** A call as the viewer reads it: "Update a record: deals · 7". */
const callShown = (call: string, input: JsonObject) => {
  const tool = agentToolNamed(toolNameOf(procedurePathOf(call)));
  return tool === undefined ? call : callTitle(tool, input);
};

/**
 * Asks the viewer whether the panel `title` may make a write that may overwrite what's stored:
 * false once they decline, another dialog takes this one's place, or `signal` aborts.
 */
const confirmWrite = (title: string, call: string, input: JsonObject, signal: AbortSignal) => {
  const answer = Promise.withResolvers<boolean>();
  if (signal.aborted) {
    answer.resolve(false);
    return answer.promise;
  }
  // `onClose` runs as soon as this dialog isn't the one shown, so until then closing is ours.
  let shown = true;
  const dismiss = () => {
    if (shown) {
      alertDialog.close();
    }
  };
  alertDialog.open(`Let ${title} make this change?`, {
    action: { label: "Allow", onClick: () => answer.resolve(true), variant: "destructive" },
    description: `${callShown(call, input)}. It may overwrite what's stored; undo it from the activity log.`,
    onClose: () => {
      shown = false;
      signal.removeEventListener("abort", dismiss);
      answer.resolve(false);
    },
  });
  signal.addEventListener("abort", dismiss, { once: true });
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
  // Read through refs, so attaching depends only on what lasts as long as the document: running it
  // again closes the bridge, and the loaded document never connects again. What does change it,
  // its calls or workspace, remounts this (FramePanel's key).
  const declared = useRef(calls);
  const latestTitle = useRef(title);
  const connection = useRef<FrameConnection | null>(null);
  const latestContext = useRef(context);
  const peek = useRecordPeek();
  const latestPeek = useRef(peek);
  const object = context?.object;
  const recordId = context?.recordId;

  const attach = useCallback(
    (iframe: HTMLIFrameElement) => {
      const current = frameConnection(
        {
          calls: declared.current,
          confirm: (call, input, signal) => confirmWrite(latestTitle.current, call, input, signal),
          navigate: (to) => host.navigate(hrefOf(host.slug, to)),
          openRecord: (target, id) => {
            const open = latestPeek.current;
            if (open === null) {
              host.navigate(recordHref(host.slug, target, id));
            } else {
              open({ object: target, recordId: id });
            }
          },
          queryClient,
          resize: (next) => setHeight(clampHeight(next)),
          toast: (message, tone) => toast[tone](message),
          // A click or key press in the frame activates the page too; focus alone doesn't, and a
          // frame can focus itself.
          viewerActing: () =>
            navigator.userActivation.isActive && document.activeElement === iframe,
          workspace: host.slug,
        },
        () => contextMessageOf(latestContext.current),
        () => {
          console.warn(
            `[plugins] ${latestTitle.current}'s frame loaded another page, so it was stopped`,
          );
          setStopped(true);
        },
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
    [host, queryClient],
  );

  useEffect(() => {
    latestTitle.current = title;
  }, [title]);

  useEffect(() => {
    latestPeek.current = peek;
  }, [peek]);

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

  // The bridge connects on the document's load, which a server-rendered iframe could fire before
  // hydration attaches to it: the iframe exists only in the browser.
  const hydrated = useIsHydrated();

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
 * calls answered: its HTML is trusted code. So it writes and takes the viewer elsewhere only while
 * they're using it, a write that may overwrite data asks them first, and a frame that loads another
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
  // The document, the calls it may make and the workspace they run in go together: a change to
  // any loads it anew.
  const { slug } = useHost();
  const frameKey = JSON.stringify([slug, body.html, body.calls]);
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
