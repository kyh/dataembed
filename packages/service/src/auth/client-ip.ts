/**
 * Where better-auth reads the client IP its rate limits are keyed on (`advanced.ipAddress`).
 *
 * By default better-auth trusts a single-valued X-Forwarded-For, which a client can send itself:
 * `next start` only fills that header in when it is absent, so a client rotating it gets a fresh
 * rate-limit bucket per request. Behind a proxy, name the header it overwrites with the client's
 * address (`AUTH_CLIENT_IP_HEADER`), or list the proxies (`AUTH_TRUSTED_PROXIES`) so
 * X-Forwarded-For is read from the right, past them, to the address they saw. A directly exposed
 * `next start` has no trustworthy header at all; put a proxy in front and configure it.
 */

export const SPOOFABLE_CLIENT_IP_WARNING =
  "auth rate limits trust X-Forwarded-For; set AUTH_TRUSTED_PROXIES or AUTH_CLIENT_IP_HEADER behind a proxy";

/** Vercel's own client-address header first; its X-Forwarded-For is set by the platform too. */
const VERCEL_IP_HEADERS = ["x-vercel-forwarded-for", "x-forwarded-for"];

export interface ClientIpSettings {
  /** `AUTH_CLIENT_IP_HEADER`: one header a proxy sets to the client's address. */
  header: string | undefined;
  /** `AUTH_TRUSTED_PROXIES`: proxy addresses and CIDR ranges. */
  trustedProxies: readonly string[];
  /** Whether the app runs on Vercel, whose edge sets the forwarding headers itself. */
  vercel: boolean;
}

/** better-auth's `advanced.ipAddress` options (only the ones set here). */
export interface IpAddressOptions {
  ipAddressHeaders?: string[];
  trustedProxies?: string[];
}

export interface ClientIpConfig {
  ipAddress: IpAddressOptions;
  /** True when nothing was configured: the client IP is whatever X-Forwarded-For claims. */
  spoofable: boolean;
}

/** The `advanced.ipAddress` options for these settings, and whether a client can spoof its IP. */
export const clientIpConfig = ({
  header,
  trustedProxies,
  vercel,
}: ClientIpSettings): ClientIpConfig => {
  if (header || trustedProxies.length > 0) {
    const ipAddress: IpAddressOptions = {};
    if (header) {
      ipAddress.ipAddressHeaders = [header];
    }
    if (trustedProxies.length > 0) {
      ipAddress.trustedProxies = [...trustedProxies];
    }
    return { ipAddress, spoofable: false };
  }
  if (vercel) {
    return { ipAddress: { ipAddressHeaders: [...VERCEL_IP_HEADERS] }, spoofable: false };
  }
  return { ipAddress: {}, spoofable: true };
};
