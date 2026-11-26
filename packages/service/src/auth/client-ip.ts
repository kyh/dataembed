export const SPOOFABLE_CLIENT_IP_WARNING =
  "auth rate limits trust X-Forwarded-For; set AUTH_TRUSTED_PROXIES or AUTH_CLIENT_IP_HEADER behind a proxy";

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

export const clientIpConfig = ({ header, trustedProxies, vercel }: ClientIpSettings) => {
  if ((header !== undefined && header !== "") || trustedProxies.length > 0) {
    const ipAddress: IpAddressOptions = {};

    if (header !== undefined && header !== "") {
      ipAddress.ipAddressHeaders = [header];
    }

    if (trustedProxies.length > 0) {
      ipAddress.trustedProxies = [...trustedProxies];
    }

    return { ipAddress, spoofable: false } satisfies ClientIpConfig;
  }

  if (vercel) {
    return {
      ipAddress: { ipAddressHeaders: [...VERCEL_IP_HEADERS] },
      spoofable: false,
    } satisfies ClientIpConfig;
  }

  return { ipAddress: {}, spoofable: true } satisfies ClientIpConfig;
};
