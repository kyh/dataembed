// Enabling a plugin authorizes its automations: a handler acts with a member's scope (write),
// whatever the scope of the write that caused the event. A plugin doesn't hear events its own
// writes caused, so a handler can't loop. Handler failures are logged and never reach the writer.
import type { PluginEventName } from "@repo/plugin-sdk/server";

import { withDeadline } from "../deadline";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { createPluginContext } from "./context";
import type { WorkspaceEvent } from "./events";
import { isEnabled, loadInstallations } from "./installation-store";
import { pluginFailureMessage } from "./plugin-errors";
import type { PluginRegistry, RegistryOptions } from "./registry";
import { registryOf } from "./registry";

const HANDLER_TIMEOUT_MS = 30_000;

type Installations = Awaited<ReturnType<typeof loadInstallations>>;

const batchInstallations = new WeakMap<object, Promise<Installations>>();

/** Once per batch: a plugin turned off mid-batch still hears the rest. A failed read isn't kept. */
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

/** Actions a caller invokes directly (`runPluginAction`) keep that caller's scope instead. */
const deliver = async <TName extends PluginEventName>(
  registry: PluginRegistry,
  event: WorkspaceEvent<TName>,
) => {
  const { actor, organizationId } = event.workspace;
  const initiator = createWorkspaceContext({
    actor,
    organizationId,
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

export const dispatchWorkspaceEvent = (event: WorkspaceEvent, options: RegistryOptions = {}) =>
  deliver(registryOf(options), event);
