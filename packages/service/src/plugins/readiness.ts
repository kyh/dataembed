// Readiness never decides whether a plugin is available: its sections stay and say what is
// missing.
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { agentUnavailableReason } from "../agent/availability";

/** Why a plugin that is on can't run here yet, or null when it can. */
export const unreadyReason = (manifest: PluginManifest): string | null =>
  manifest.requiresAi ? agentUnavailableReason() : null;
