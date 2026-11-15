// IPv6 forms that embed an IPv4 address (mapped, translated, NAT64, 6to4) are judged by the address
// they embed: each blocked IPv4 range is blocked again inside every one of them.
import { BlockList, isIP } from "node:net";

interface CidrEntry {
  cidr: string;
  label: string;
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

/**
 * The first 96 bits of IPv6 prefixes whose low 32 are the IPv4 address traffic really goes to.
 * Each is listed even where Node matches it natively: it matches `::ffff:10.0.0.1` but not the
 * translated `::ffff:0:a00:1`.
 */
const EMBEDDING_IPV6: readonly { head: string; label: string }[] = [
  { head: "::", label: "IPv4-compatible (deprecated); also covers :: and ::1" },
  { head: "::ffff:", label: "IPv4-mapped" },
  { head: "::ffff:0:", label: "IPv4-translated" },
  { head: "64:ff9b::", label: "NAT64 well-known prefix" },
];

/** 6to4 (2002::/16) carries the IPv4 address in bits 16–47. */
const sixToFourOf = (ipv4: string) => {
  const [a = 0, b = 0, c = 0, d = 0] = ipv4.split(".").map(Number);
  return `2002:${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}::`;
};

const subnetOf = ({ cidr }: CidrEntry) => {
  const [address = "", prefix = ""] = cidr.split("/");
  return { address, prefix: Number(prefix) };
};

const blocked = new BlockList();
for (const { address, prefix } of BLOCKED_IPV4.map(subnetOf)) {
  blocked.addSubnet(address, prefix, "ipv4");
  for (const { head } of EMBEDDING_IPV6) {
    blocked.addSubnet(`${head}${address}`, 96 + prefix, "ipv6");
  }
  blocked.addSubnet(sixToFourOf(address), 16 + prefix, "ipv6");
}
for (const { address, prefix } of BLOCKED_IPV6.map(subnetOf)) {
  blocked.addSubnet(address, prefix, "ipv6");
}

/**
 * Anything that isn't an IP literal is blocked too, as is one with a zone id (`fe80::1%eth0`),
 * which `isIP` accepts and `check` never matches: fail closed.
 */
export const isBlockedAddress = (address: string) => {
  const family = isIP(address);
  return (
    family === 0 || address.includes("%") || blocked.check(address, family === 4 ? "ipv4" : "ipv6")
  );
};
