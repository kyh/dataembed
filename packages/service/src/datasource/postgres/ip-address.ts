/**
 * IP literal parsing and the SSRF blocklist for customer database hosts: every private,
 * loopback, link-local, CGNAT, multicast, documentation and otherwise reserved range, for IPv4
 * and IPv6 — including IPv6 forms that embed an IPv4 address (mapped, translated, NAT64, 6to4),
 * which are judged by the address they embed.
 */
import { isIPv4, isIPv6 } from "node:net";

interface CidrEntry {
  cidr: string;
  label: string;
}

interface Ipv4Range {
  base: number;
  prefix: number;
}

interface Ipv6Range {
  base: bigint;
  prefix: number;
}

const BLOCKED_IPV4: readonly CidrEntry[] = [
  { cidr: "0.0.0.0/8", label: "this network" },
  { cidr: "10.0.0.0/8", label: "private" },
  { cidr: "100.64.0.0/10", label: "carrier-grade NAT" },
  { cidr: "127.0.0.0/8", label: "loopback" },
  { cidr: "169.254.0.0/16", label: "link-local (cloud metadata)" },
  { cidr: "172.16.0.0/12", label: "private" },
  { cidr: "192.0.0.0/24", label: "IETF protocol assignments" },
  { cidr: "192.0.2.0/24", label: "TEST-NET-1" },
  { cidr: "192.88.99.0/24", label: "6to4 relay anycast" },
  { cidr: "192.168.0.0/16", label: "private" },
  { cidr: "198.18.0.0/15", label: "benchmarking" },
  { cidr: "198.51.100.0/24", label: "TEST-NET-2" },
  { cidr: "203.0.113.0/24", label: "TEST-NET-3" },
  { cidr: "224.0.0.0/4", label: "multicast" },
  { cidr: "240.0.0.0/4", label: "reserved and broadcast" },
];

const BLOCKED_IPV6: readonly CidrEntry[] = [
  { cidr: "64:ff9b:1::/48", label: "local-use NAT64" },
  { cidr: "100::/64", label: "discard-only" },
  { cidr: "2001::/23", label: "IETF protocol assignments (Teredo, ORCHID, benchmarking)" },
  { cidr: "2001:db8::/32", label: "documentation" },
  { cidr: "3fff::/20", label: "documentation" },
  { cidr: "5f00::/16", label: "SRv6 SIDs" },
  { cidr: "fc00::/7", label: "unique local" },
  { cidr: "fe80::/10", label: "link-local" },
  { cidr: "fec0::/10", label: "site-local (deprecated)" },
  { cidr: "ff00::/8", label: "multicast" },
];

/** IPv6 prefixes whose low 32 bits are the IPv4 address traffic really goes to. */
const EMBEDDING_IPV6: readonly CidrEntry[] = [
  { cidr: "::/96", label: "IPv4-compatible (deprecated); also covers :: and ::1" },
  { cidr: "::ffff:0:0/96", label: "IPv4-mapped" },
  { cidr: "::ffff:0:0:0/96", label: "IPv4-translated" },
  { cidr: "64:ff9b::/96", label: "NAT64 well-known prefix" },
];

/** 6to4 carries the IPv4 address in bits 16–47. */
const SIX_TO_FOUR: CidrEntry = { cidr: "2002::/16", label: "6to4" };

const TWO_POW_16 = 65_536n;
const TWO_POW_32 = 4_294_967_296n;

/** Parses a dotted-quad IPv4 literal into an unsigned 32-bit number; null if it is not one. */
export const parseIpv4 = (text: string) => {
  if (!isIPv4(text)) {
    return null;
  }
  return text.split(".").reduce((acc, octet) => acc * 256 + Number(octet), 0);
};

const hextetsOf = (part: string) => {
  if (part === "") {
    return [];
  }
  const groups = part.split(":");
  const last = groups.at(-1) ?? "";
  if (!last.includes(".")) {
    return groups.map((group) => Number.parseInt(group, 16));
  }
  const ipv4 = parseIpv4(last) ?? 0;
  return [
    ...groups.slice(0, -1).map((group) => Number.parseInt(group, 16)),
    Math.floor(ipv4 / 65_536),
    ipv4 % 65_536,
  ];
};

/** Parses an IPv6 literal (`::` compression and a dotted IPv4 tail allowed) into a 128-bit int. */
export const parseIpv6 = (text: string) => {
  if (!isIPv6(text) || text.includes("%")) {
    return null;
  }
  const [head = "", tail] = text.split("::");
  const front = hextetsOf(head);
  const back = tail === undefined ? [] : hextetsOf(tail);
  const zeros = Array.from({ length: 8 - front.length - back.length }, () => 0);
  return [...front, ...zeros, ...back].reduce(
    (acc, hextet) => acc * TWO_POW_16 + BigInt(hextet),
    0n,
  );
};

const parseIpv4Range = (entry: CidrEntry): Ipv4Range => {
  const [address = "", prefix = "32"] = entry.cidr.split("/");
  return { base: parseIpv4(address) ?? 0, prefix: Number(prefix) };
};

const parseIpv6Range = (entry: CidrEntry): Ipv6Range => {
  const [address = "", prefix = "128"] = entry.cidr.split("/");
  return { base: parseIpv6(address) ?? 0n, prefix: Number(prefix) };
};

const inIpv4Range = (value: number, range: Ipv4Range) => {
  const size = 2 ** (32 - range.prefix);
  return Math.floor(value / size) === Math.floor(range.base / size);
};

const inIpv6Range = (value: bigint, range: Ipv6Range) => {
  const size = 2n ** BigInt(128 - range.prefix);
  return value / size === range.base / size;
};

const blockedIpv4 = BLOCKED_IPV4.map(parseIpv4Range);
const blockedIpv6 = BLOCKED_IPV6.map(parseIpv6Range);
const embeddingIpv6 = EMBEDDING_IPV6.map(parseIpv6Range);
const sixToFour = parseIpv6Range(SIX_TO_FOUR);

const isBlockedIpv4 = (value: number) => blockedIpv4.some((range) => inIpv4Range(value, range));

const isBlockedIpv6 = (value: bigint) => {
  if (embeddingIpv6.some((range) => inIpv6Range(value, range))) {
    return isBlockedIpv4(Number(value % TWO_POW_32));
  }
  if (inIpv6Range(value, sixToFour)) {
    return isBlockedIpv4(Number((value / 2n ** 80n) % TWO_POW_32));
  }
  return blockedIpv6.some((range) => inIpv6Range(value, range));
};

/**
 * True when `address` must not be connected to: any private or reserved range, or anything that
 * is not an IP literal at all (fail closed).
 */
export const isBlockedAddress = (address: string) => {
  const ipv4 = parseIpv4(address);
  if (ipv4 !== null) {
    return isBlockedIpv4(ipv4);
  }
  const ipv6 = parseIpv6(address);
  if (ipv6 !== null) {
    return isBlockedIpv6(ipv6);
  }
  return true;
};
