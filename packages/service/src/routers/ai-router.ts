/** STUB — the AI settings service replaces these handlers. Model keys: people only. */
import { os, requireWorkspace } from "../orpc";
import { notImplemented } from "./not-implemented";

const person = os.ai.use(requireWorkspace("session"));

export const aiRouter = {
  getSettings: person.getSettings.handler(notImplemented),
  testSettings: person.testSettings.handler(notImplemented),
  updateSettings: person.updateSettings.handler(notImplemented),
};
