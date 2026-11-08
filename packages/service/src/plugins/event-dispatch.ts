/**
 * Fans a workspace event (`plugins/events.ts`) out to plugins' `api.events.on` handlers: the
 * handlers of plugins enabled in the event's workspace, each with its own context, concurrently;
 * the delivery settles once every handler did (each has `HANDLER_TIMEOUT_MS`), which is when an
 * at-least-once record event counts as delivered (`crm/announcements.ts`). Enabling a plugin authorizes its
 * automations: a handler acts with every scope of the workspace, whatever
 * the scopes of the API key or agent whose write caused the event. A plugin doesn't hear events
 * its own writes caused, so a handler can't loop. Handler failures are logged and never reach
 * the writer.
 */
import type { PluginEventName } from "@repo/plugin-sdk/server";

import { withDeadline } from "../deadline";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { createPluginContext } from "./context";
import type { WorkspaceEvent } from "./events";
import { isEnabled, loadInstallations } from "./installation-store";
import { pluginFailureMessage } from "./plugin-errors";
import type { PluginRegistry, RegistryOptions } from "./registry";
import { registryOf } from "./registry";

/** Time budget of one handler call (an announcement's lease outlasts it: `crm/bookkeeping.ts`). */
const HANDLER_TIMEOUT_MS = 30_000;

type Installations = Awaited<ReturnType<typeof loadInstallations>>;

/** The plugins' installations read for a batch of events (see `WorkspaceEvent.batch`). */
const batchInstallations = new WeakMap<object, Promise<Installations>>();

/**
 * The event's workspace's plugin installations: read once per batch, else per event. A plugin
 * turned off while a batch is delivered still hears the rest of it. A read that failed isn't kept.
 */
const installationsFor = async <TName extends PluginEventName>({
  batch,
  workspace: { organizationId },
}: WorkspaceEvent<TName>): Promise<Installations> => {
  if (!batch) {
    return await loadInstallations(organizationId);
  }
  const known = batchInstallations.get(batch);
  if (known) {
    return await known;
  }
  const loading = loadInstallations(organizationId);
  batchInstallations.set(batch, loading);
  try {
    return await loading;
  } catch (error) {
    if (batchInstallations.get(batch) === loading) {
      batchInstallations.delete(batch);
    }
    throw error;
  }
};

/**
 * Runs the enabled plugins' handlers for one event. The initiator keeps the causer as actor but
 * carries every scope: enabling a plugin authorizes its automations, so a record created by a
 * records-only API key or over MCP still reaches them. Writes are the plugin's own
 * (`pluginWorkspace`). Actions a caller invokes directly (`runPluginAction`) keep that caller's
 * scopes.
 */
const deliver = async <TName extends PluginEventName>(
  registry: PluginRegistry,
  event: WorkspaceEvent<TName>,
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
  const installationOf = await installationsFor(event);
  await Promise.all(
    listening.map(async (entry) => {
      const plugin = registry.plugins.get(entry.pluginId);
      if (!plugin) {
        return;
      }
      const installation = installationOf(plugin.manifest.id);
      if (!isEnabled(plugin.manifest, installation)) {
        return;
      }
      try {
        const ctx = createPluginContext({
          initiator,
          installation,
          plugin,
          signal: AbortSignal.timeout(HANDLER_TIMEOUT_MS),
        });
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

/**
 * Delivers one event to the handlers of the plugins on in its workspace, of the registry the
 * options name (tests run their own: `onWorkspaceEvent((event) => dispatchWorkspaceEvent(event,
 * options))`), else the app's.
 */
export const dispatchWorkspaceEvent = (event: WorkspaceEvent, options: RegistryOptions = {}) =>
  deliver(registryOf(options), event);
