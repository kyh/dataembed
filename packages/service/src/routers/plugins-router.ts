/**
 * STUB — the plugin runtime replaces these handlers (registry: `plugins/registry.ts`, events:
 * `plugins/events.ts`, context APIs: `crm/plugin-apis.ts`). Authorization is final: browsing
 * plugins needs any principal, running them `plugins:run`, configuring them a signed-in person.
 */
import { os, requireWorkspace } from "../orpc";
import { notImplemented } from "./not-implemented";

const anyPrincipal = os.plugins.use(requireWorkspace("any"));
const runner = os.plugins.use(requireWorkspace("plugins:run"));
const person = os.plugins.use(requireWorkspace("session"));

export const pluginsRouter = {
  call: runner.call.handler(notImplemented),
  get: anyPrincipal.get.handler(notImplemented),
  list: anyPrincipal.list.handler(notImplemented),
  listActions: anyPrincipal.listActions.handler(notImplemented),
  runAction: runner.runAction.handler(notImplemented),
  setEnabled: person.setEnabled.handler(notImplemented),
  updateSettings: person.updateSettings.handler(notImplemented),
};
