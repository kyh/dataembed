/**
 * The in-process bus core announces workspace events on (`record.created`, `record.updated`,
 * `record.deleted`, `attribute.created`) after the write has committed. The record and metadata
 * services emit (record events from `crm/announcements.ts`, at least once); the plugin runtime
 * subscribes and fans each event out to the enabled plugins' `api.events.on` handlers. Keeping the
 * bus here means the services never import the runtime.
 *
 * Events are announcements: listeners can't veto or change the write, and a listener that throws
 * is logged and ignored. `emitWorkspaceEvent` settles once every listener has, handlers included,
 * so an emitter knows when an event was delivered; emitters run it after the response
 * (`scheduleBackground`), never in the request.
 */
import type { PluginEventMap, PluginEventName } from "@repo/plugin-sdk/server";

import { scheduleBackground } from "../runs/background";
import type { WorkspaceContext } from "../workspace/workspace-context";

/**
 * One event of the given names (any by default): its name, payload and the workspace (with actor)
 * it happened in.
 */
export type WorkspaceEvent<TNames extends PluginEventName = PluginEventName> = {
  [TName in TNames]: {
    /**
     * The same object on events delivered one after another as one batch (an object's record
     * announcements: `crm/announcements.ts`): a listener may share what it reads for the
     * workspace across the batch, keyed on it.
     */
    batch?: object;
    name: TName;
    payload: PluginEventMap[TName];
    workspace: WorkspaceContext;
  };
}[TNames];

type WorkspaceEventListener = (event: WorkspaceEvent) => Promise<void> | void;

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
 * Announces an event to every listener. The returned promise settles when all listeners have,
 * plugin handlers included (it never rejects).
 */
export const emitWorkspaceEvent = async (event: WorkspaceEvent) => {
  runtimeListener ??= startRuntimeListener();
  await runtimeListener;
  await Promise.all([...listeners].map((listener) => deliver(listener, event)));
};

/** Announces an event after the current response (`scheduleBackground`), at most once. */
export const announceAfterResponse = (event: WorkspaceEvent) => {
  scheduleBackground(() => emitWorkspaceEvent(event), `announce ${event.name}`);
};
