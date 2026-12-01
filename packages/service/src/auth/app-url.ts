import { env } from "../env.ts";

type AppUrlEnv = Pick<
  typeof env,
  "BETTER_AUTH_URL" | "PORT" | "VERCEL_ENV" | "VERCEL_PROJECT_PRODUCTION_URL" | "VERCEL_URL"
>;

const vercelProductionUrlOf = ({
  VERCEL_PROJECT_PRODUCTION_URL,
}: Pick<AppUrlEnv, "VERCEL_PROJECT_PRODUCTION_URL">) =>
  VERCEL_PROJECT_PRODUCTION_URL === undefined ? null : `https://${VERCEL_PROJECT_PRODUCTION_URL}`;

const appUrlOf = (source: AppUrlEnv) => {
  if (source.BETTER_AUTH_URL !== undefined) {
    return source.BETTER_AUTH_URL;
  }

  const productionUrl = vercelProductionUrlOf(source);

  if (source.VERCEL_ENV === "production" && productionUrl !== null) {
    return productionUrl;
  }

  if (source.VERCEL_ENV === "preview" && source.VERCEL_URL !== undefined) {
    return `https://${source.VERCEL_URL}`;
  }

  return `http://localhost:${source.PORT ?? "3000"}`;
};

/** The Vercel project's production URL, on any of its deployments (previews included); else null. */
export const VERCEL_PRODUCTION_URL = vercelProductionUrlOf(env);

/** The origin this server is reached at: `BETTER_AUTH_URL` when set, else the Vercel deployment's, else localhost. */
export const APP_URL = appUrlOf(env);
