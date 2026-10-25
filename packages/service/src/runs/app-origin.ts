/**
 * The app's own origin, for server-to-server calls to itself (continuing a run in a fresh
 * invocation). There is no request to read it from in background work, so it comes from
 * configuration: `BETTER_AUTH_URL`, else the Vercel deployment's URL, else localhost.
 */
import { env } from "../env";

export const appOrigin = () => {
  if (env.BETTER_AUTH_URL) {
    return new URL(env.BETTER_AUTH_URL).origin;
  }
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return `http://localhost:${process.env.PORT ?? "3000"}`;
};

/**
 * Headers a call to our own deployment needs: Vercel's protection bypass, when the project set
 * one, so preview deployments behind Deployment Protection still accept the call.
 */
export const selfCallHeaders = (): Record<string, string> => {
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  return bypass ? { "x-vercel-protection-bypass": bypass } : {};
};
