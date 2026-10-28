import { env } from "../env";

/** Where the deployment is served when `BETTER_AUTH_URL` doesn't say: Vercel's URLs, else localhost. */
const deploymentUrl = () => {
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return `http://localhost:${process.env.PORT ?? "3000"}`;
};

/**
 * The app's origin: better-auth's base URL (the origin it trusts), and the origin of the links
 * the app emails (an invitation's).
 */
export const APP_URL = env.BETTER_AUTH_URL ?? deploymentUrl();
