import { env } from "../env";

/** The Vercel project's production URL, on any of its deployments (previews included); else null. */
export const VERCEL_PRODUCTION_URL =
  process.env.VERCEL_PROJECT_PRODUCTION_URL !== undefined &&
  process.env.VERCEL_PROJECT_PRODUCTION_URL !== ""
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : null;

const deploymentUrl = () => {
  if (
    process.env.VERCEL_ENV === "production" &&
    VERCEL_PRODUCTION_URL !== null &&
    VERCEL_PRODUCTION_URL !== ""
  ) {
    return VERCEL_PRODUCTION_URL;
  }

  if (
    process.env.VERCEL_ENV === "preview" &&
    process.env.VERCEL_URL !== undefined &&
    process.env.VERCEL_URL !== ""
  ) {
    return `https://${process.env.VERCEL_URL}`;
  }

  return `http://localhost:${process.env.PORT ?? "3000"}`;
};

export const APP_URL = env.BETTER_AUTH_URL ?? deploymentUrl();
