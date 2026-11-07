import { withProtectionBypass } from "../auth/app-url";

/**
 * A read of every plugin's state waits for this at most, and settings pages wait on that read
 * (a grid makes it too, beside its page): shorter than the plugin deadline, since a hung eve
 * mustn't hold the rest of the app.
 */
const HEALTH_TIMEOUT_MS = 3000;

/**
 * Whether eve answers its health check at `eveUrl` (the app's own origin, as `threads.ts` reaches
 * it). A refused connection, a proxy's 500 and a timeout all mean it can't be used now.
 */
export const eveAnswers = async (eveUrl: string, signal: AbortSignal): Promise<boolean> => {
  try {
    const response = await fetch(`${eveUrl}/eve/v1/health`, {
      headers: withProtectionBypass({}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(HEALTH_TIMEOUT_MS)]),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
};
