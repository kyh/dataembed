/**
 * The in-process bus core announces workspace events on (`record.created`, `record.updated`,
 * `record.deleted`, `attribute.created`) after the write has committed. The record and metadata
 * services emit (record events from `crm/announcements.ts`, at least once); each event goes to the
 * plugin runtime's dispatch (`event-dispatch.ts`), which fans it out to the enabled plugins'
 * `api.events.on` handlers, and to any observer (`onWorkspaceEvent`). The dispatch is the one
 * late-bound edge (O16): the services emit here and can't import the runtime (it builds on them),
 * yet every entry point that writes — the API, MCP, the copilot's tools — must reach plugins.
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

/** Observes every workspace event (tests dispatch to their own registry); returns the unsubscribe. */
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

/** The plugin runtime's dispatch, imported once, on the first event (null when it failed to load). */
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

/**
 * Announces an event to the plugins' handlers and every observer. The returned promise settles
 * when all of them have (it never rejects).
 */
export const emitWorkspaceEvent = async (event: WorkspaceEvent) => {
  dispatch ??= loadDispatch();
  const plugins = await dispatch;
  const targets = plugins ? [plugins, ...listeners] : [...listeners];
  await Promise.all(targets.map((listener) => deliver(listener, event)));
};

/** Announces an event after the current response (`scheduleBackground`), at most once. */
export const announceAfterResponse = (event: WorkspaceEvent) => {
  scheduleBackground(() => emitWorkspaceEvent(event), `announce ${event.name}`);
};
