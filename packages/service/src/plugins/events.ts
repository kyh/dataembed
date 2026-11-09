// The one late-bound edge: the services emit here and can't import the plugin runtime (it builds
// on them), yet every entry point that writes must reach plugins. Events are announcements, at most
// once, after commit: listeners can't veto the write, and one that throws is logged and ignored.
import type { PluginEventMap, PluginEventName } from "@repo/plugin-sdk/server";

import { scheduleBackground } from "../background";
import type { WorkspaceContext } from "../workspace/workspace-context";

export type WorkspaceEvent<TNames extends PluginEventName = PluginEventName> = {
  [TName in TNames]: {
    /** Shared by a batch's events, so a listener may share what it reads across the batch. */
    batch?: object;
    name: TName;
    payload: PluginEventMap[TName];
    workspace: WorkspaceContext;
  };
}[TNames];

type WorkspaceEventListener = (event: WorkspaceEvent) => Promise<void> | void;

const listeners = new Set<WorkspaceEventListener>();

export const onWorkspaceEvent = (observer: WorkspaceEventListener) => {
  listeners.add(observer);
  return () => {
    listeners.delete(observer);
  };
};

const deliver = async (listener: WorkspaceEventListener, event: WorkspaceEvent) => {
  try {
    await listener(event);
  } catch (error) {
    console.error(`[plugins] "${event.name}" listener failed`, error);
  }
};

let dispatch: Promise<WorkspaceEventListener | null> | null = null;

const loadDispatch = async (): Promise<WorkspaceEventListener | null> => {
  try {
    const { dispatchWorkspaceEvent } = await import("./event-dispatch");
    return (event) => dispatchWorkspaceEvent(event);
  } catch (error) {
    console.error("[plugins] couldn't load the plugin event dispatch", error);
    return null;
  }
};

/** Settles when every listener has; never rejects. */
export const emitWorkspaceEvent = async (event: WorkspaceEvent) => {
  dispatch ??= loadDispatch();
  const plugins = await dispatch;
  const targets = plugins ? [plugins, ...listeners] : [...listeners];
  await Promise.all(targets.map((listener) => deliver(listener, event)));
};

/** One after another, each once every listener of the one before settled. */
export const announceAllAfterResponse = (events: readonly WorkspaceEvent[]) => {
  if (events.length === 0) {
    return;
  }
  scheduleBackground(async () => {
    for (const event of events) {
      await emitWorkspaceEvent(event);
    }
  }, `announce ${events.length} events`);
};
