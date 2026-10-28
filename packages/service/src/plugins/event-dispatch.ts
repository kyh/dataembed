/**
 * Fans workspace events (`plugins/events.ts`) out to plugins' `api.events.on` handlers: the
 * handlers of plugins enabled in the event's workspace, each with its own context, concurrently;
 * the delivery settles once every handler did (each has `HANDLER_TIMEOUT_MS`), which is when an
 * at-least-once record event counts as delivered (`crm/announcements.ts`). Enabling a plugin authorizes its
 * automations: a handler (and any run it starts) acts with every scope of the workspace, whatever
 * the scopes of the API key or agent whose write caused the event. A plugin doesn't hear events
 * its own writes caused, so a handler can't loop. Handler failures are logged and never reach
 * the writer.
 */
import type { PluginEventName } from "@repo/plugin-sdk/server";

import type { EngineOptions } from "../runs/engine";
import { createRuntimeContext } from "../runs/engine";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { withDeadline } from "./deadline";
import type { WorkspaceEvent } from "./events";
import { onWorkspaceEvent } from "./events";
import { loadInstallations } from "./installation-store";
import { pluginFailureMessage } from "./plugin-errors";
import type { PluginRegistry } from "./registry";
import { registryOf } from "./registry";

/** Time budget of one handler call (an announcement's lease outlasts it: `crm/bookkeeping.ts`). */
const HANDLER_TIMEOUT_MS = 30_000;

/**
 * Runs the enabled plugins' handlers for one event. The initiator keeps the causer as actor (so
 * runs a handler starts name them as `startedBy`) but carries every scope: enabling a plugin
 * authorizes its automations, so a record created by a records-only API key or over MCP still
 * gets its AI attributes filled. Writes are the plugin's own (`pluginWorkspace`). Actions a
 * caller invokes directly (`runPluginAction`) keep that caller's scopes.
 */
const deliver = async <TName extends PluginEventName>(
  registry: PluginRegistry,
  event: WorkspaceEvent<TName>,
  options: EngineOptions,
) => {
  const { actor, organizationId } = event.workspace;
  const initiator = createWorkspaceContext({
    actor,
    organizationId,
    scopes: "all",
    userId: event.workspace.userId,
  });
  const listening = registry.eventHandlers[event.name].filter(
    (entry) => !(actor.type === "plugin" && actor.id === entry.pluginId),
  );
  if (listening.length === 0) {
    return;
  }
  const installationOf = await loadInstallations(organizationId);
  await Promise.all(
    listening.map(async (entry) => {
      const plugin = registry.plugins.get(entry.pluginId);
      if (!plugin) {
        return;
      }
      const installation = installationOf(plugin.manifest);
      if (!installation.enabled) {
        return;
      }
      try {
        const ctx = await createRuntimeContext(
          {
            initiator,
            installation,
            origin: `event:${event.name}`,
            plugin,
            run: null,
            signal: AbortSignal.timeout(HANDLER_TIMEOUT_MS),
          },
          options,
        );
        await withDeadline(entry.handler({ ctx, event: event.payload }), ctx.signal);
      } catch (error) {
        console.error(
          `[plugins] ${entry.pluginId} "${event.name}" handler failed: ${pluginFailureMessage(error)}`,
          error,
        );
      }
    }),
  );
};

let stopDefault: (() => void) | null = null;

/**
 * Subscribes plugin handlers to workspace events. Without a registry it installs the app's
 * dispatch once per process (idempotent); with one (tests) it adds a separate subscription.
 * Returns the unsubscribe function.
 */
export const startPluginEventDispatch = (options: EngineOptions = {}) => {
  const subscribe = () => {
    const registry = registryOf(options);
    return onWorkspaceEvent((event) => deliver(registry, event, options));
  };
  if (options.registry) {
    return subscribe();
  }
  stopDefault ??= subscribe();
  return stopDefault;
};
