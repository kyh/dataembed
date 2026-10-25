/**
 * The origin serving eve's HTTP channel. The Next app mounts eve at `/eve/v1/*`, so the app's
 * own origin works; `EVE_ORIGIN` overrides it for split deployments. Forwarded-host headers are
 * client-controlled outside Vercel, so they are only trusted there.
 */
import { env } from "../env";

export const resolveEveOrigin = (headers: Headers): string => {
  if (env.EVE_ORIGIN) {
    return new URL(env.EVE_ORIGIN).origin;
  }
  if (process.env.VERCEL) {
    const host = headers.get("x-forwarded-host") ?? headers.get("host");
    if (host) {
      const proto = headers.get("x-forwarded-proto") ?? "https";
      return `${proto}://${host}`;
    }
  }
  return `http://localhost:${process.env.PORT ?? "3000"}`;
};
