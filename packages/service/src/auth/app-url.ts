import { env } from "../env";

/** The Vercel project's production URL, on any of its deployments (previews included); else null. */
export const VERCEL_PRODUCTION_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : null;

/** Where the deployment is served when `BETTER_AUTH_URL` doesn't say: Vercel's URLs, else localhost. */
const deploymentUrl = () => {
  if (process.env.VERCEL_ENV === "production" && VERCEL_PRODUCTION_URL) {
    return VERCEL_PRODUCTION_URL;
  }
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return `http://localhost:${process.env.PORT ?? "3000"}`;
};

/**
 * The app's origin, with no trailing slash: better-auth's base URL (the origin it trusts), the
 * base of the OAuth issuer and the MCP resource, and the origin of the links the app emails (an
 * invitation's).
 */
export const APP_URL = env.BETTER_AUTH_URL ?? deploymentUrl();
