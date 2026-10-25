/**
 * The in-process bus core announces workspace events on (`record.created`, `record.updated`,
 * `record.deleted`, `attribute.created`) after the write has committed. The record and metadata
 * services emit; the plugin runtime subscribes and fans each event out to the enabled plugins'
 * `api.events.on` handlers. Keeping the bus here means the services never import the runtime.
 *
 * Events are announcements: listeners can't veto or change the write, and a listener that throws
 * is logged and ignored. Listeners should return quickly — schedule slow work (model calls,
 * runs) instead of awaiting it, since the emitter does not wait for them.
 */
import type { PluginEventMap, PluginEventName } from "@repo/plugin-sdk/server";

import type { WorkspaceContext } from "../workspace/workspace-context";

/** One event: its name, payload and the workspace (with actor) it happened in. */
export type WorkspaceEvent = {
  [TName in PluginEventName]: {
    name: TName;
    payload: PluginEventMap[TName];
    workspace: WorkspaceContext;
  };
}[PluginEventName];

export type WorkspaceEventListener = (event: WorkspaceEvent) => Promise<void> | void;

const listeners = new Set<WorkspaceEventListener>();

/** Subscribes to every workspace event; returns the unsubscribe function. */
export const onWorkspaceEvent = (listener: WorkspaceEventListener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const deliver = async (listener: WorkspaceEventListener, event: WorkspaceEvent) => {
  try {
    await listener(event);
  } catch (error) {
    console.error(`[plugins] "${event.name}" listener failed`, error);
  }
};

let runtimeListener: Promise<void> | null = null;

/**
 * Subscribes the plugin runtime's dispatch (`event-dispatch.ts`). Loaded lazily on the first
 * event: the services emit here and can't import the runtime (it builds on them), yet every
 * entry point that writes — the API, MCP, the copilot's tools — must reach plugins.
 */
const startRuntimeListener = async () => {
  try {
    const { startPluginEventDispatch } = await import("./event-dispatch");
    startPluginEventDispatch();
  } catch (error) {
    console.error("[plugins] couldn't start the plugin event dispatch", error);
  }
};

/**
 * Announces an event to every listener. The returned promise settles when all listeners have
 * (it never rejects); writers fire and forget it with `void`.
 */
export const emitWorkspaceEvent = async (event: WorkspaceEvent) => {
  runtimeListener ??= startRuntimeListener();
  await runtimeListener;
  await Promise.all([...listeners].map((listener) => deliver(listener, event)));
};
