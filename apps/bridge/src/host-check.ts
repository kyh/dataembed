import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import ipaddr from "ipaddr.js";

const REFUSED_RANGES = new Set(["broadcast", "linkLocal", "multicast", "reserved", "unspecified"]);

const judged = (address: string) => {
  const parsed = ipaddr.process(address);

  return parsed instanceof ipaddr.IPv6 && parsed.isIPv4MappedAddress()
    ? parsed.toIPv4Address()
    : parsed;
};

/**
 * Why the bridge won't connect to `address`, or null when it will: loopback (a tunnel's local port),
 * private ranges, Tailscale's 100.64.0.0/10 and fd7a:115c:a1e0::/48, and public addresses pass;
 * link-local (a cloud machine's metadata service), multicast, broadcast, unspecified and reserved
 * ranges never do.
 */
export const addressProblem = (address: string) => {
  if (isIP(address) === 0 || address.includes("%") || !ipaddr.isValid(address)) {
    return `${address} isn't a plain IP address.`;
  }

  const range = judged(address).range();

  return REFUSED_RANGES.has(range)
    ? `${address} is in a ${range} range, which the bridge never connects to.`
    : null;
};

const lookupAll = async (host: string) => {
  const found = await lookup(host, { all: true, order: "verbatim" });

  return found.map(({ address }) => address);
};

export class TargetRefusedError extends Error {
  readonly code = "BLOCKED";

  constructor(message: string) {
    super(message);
    this.name = "TargetRefusedError";
  }
}

/**
 * The address to connect to for `host`, resolved here (MagicDNS names and /etc/hosts included):
 * the first it resolves to, once every one of them passes `addressProblem`.
 */
export const resolveTarget = async (host: string) => {
  const addresses = isIP(host) === 0 ? await lookupAll(host) : [host];
  const [first] = addresses;
  const problem = addresses.map(addressProblem).find((found) => found !== null);

  if (problem !== undefined && problem !== null) {
    throw new TargetRefusedError(problem);
  }

  if (first === undefined) {
    throw new TargetRefusedError(`${host} resolves to no address.`);
  }

  return first;
};

/**
 * A copy's other side, a cloud source the server names: a public address only, so the server can
 * never point this computer at its own network. `allowPrivate` (this computer's owner's
 * `DATAEMBED_BRIDGE_ALLOW_PRIVATE_HOSTS`, for development) lets any `addressProblem` passes.
 */
export const resolveRemote = async (host: string, allowPrivate: boolean) => {
  const addresses = isIP(host) === 0 ? await lookupAll(host) : [host];
  const [first] = addresses;

  const problem = addresses
    .map((address) => {
      const general = addressProblem(address);

      return general === null && !allowPrivate && judged(address).range() !== "unicast"
        ? `${address} isn't a public address, which a copy's cloud side must be.`
        : general;
    })
    .find((found) => found !== null);

  if (problem !== undefined && problem !== null) {
    throw new TargetRefusedError(problem);
  }

  if (first === undefined) {
    throw new TargetRefusedError(`${host} resolves to no address.`);
  }

  return first;
};
