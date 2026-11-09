// better-auth trusts a single-valued X-Forwarded-For by default, which a client can send itself
// (`next start` fills it only when absent), so a rotating client gets a fresh bucket per request.

export const SPOOFABLE_CLIENT_IP_WARNING =
  "auth rate limits trust X-Forwarded-For; set AUTH_TRUSTED_PROXIES or AUTH_CLIENT_IP_HEADER behind a proxy";

/** Vercel's own client-address header first; its X-Forwarded-For is set by the platform too. */
const VERCEL_IP_HEADERS = ["x-vercel-forwarded-for", "x-forwarded-for"];

interface ClientIpSettings {
  header: string | undefined;
  trustedProxies: readonly string[];
  vercel: boolean;
}

interface IpAddressOptions {
  ipAddressHeaders?: string[];
  trustedProxies?: string[];
}

interface ClientIpConfig {
  ipAddress: IpAddressOptions;
  spoofable: boolean;
}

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
