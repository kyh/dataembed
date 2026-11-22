const LOOPBACK_NAMES = new Set(["localhost", "0.0.0.0", "::", "::1"]);

const LOOPBACK_IPV4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u;

const PRIVATE_IPV4 =
  /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/u;

const PRIVATE_IPV6 = /^f[cd][\da-f]{2}:/iu;

const PRIVATE_NAME = /\.(?:local|localhost|internal|lan|home\.arpa|ts\.net)$/iu;

type HostKind = "local" | "private" | "public" | "service";

/**
 * Where a host is, as the connect form reads it: this computer (`local`), a private network, a VPN
 * or Tailscale (`private`), a bare name only a network's own DNS resolves (`service`), or the
 * internet (`public`). Only `public` is a cloud source's: the others are reached from a computer.
 */
export const hostKindOf = (typed: string) => {
  const host = typed
    .trim()
    .toLowerCase()
    .replace(/^\[(?<inner>.*)\]$/u, "$<inner>");

  if (LOOPBACK_NAMES.has(host) || LOOPBACK_IPV4.test(host)) {
    return "local" satisfies HostKind;
  }

  if (!host.includes(".") && !host.includes(":")) {
    return "service" satisfies HostKind;
  }

  return PRIVATE_IPV4.test(host) || PRIVATE_IPV6.test(host) || PRIVATE_NAME.test(host)
    ? ("private" satisfies HostKind)
    : ("public" satisfies HostKind);
};

/** A host only a computer on its network reaches, so the form serves it from one. */
export const isComputerHost = (host: string) => host.trim() !== "" && hostKindOf(host) !== "public";
