// IPv6 forms that embed an IPv4 address are judged by the address they embed. ipaddr.js unwraps
// only the IPv4-mapped form (`process`): it calls the translated, NAT64 and 6to4 forms reserved,
// which would refuse a public IPv4 behind them, and the deprecated IPv4-compatible `::a.b.c.d`
// unicast, which would let `::127.0.0.1` through.
import { isIP } from "node:net";

import ipaddr from "ipaddr.js";

const EMBEDDING_IPV6: readonly (readonly [range: [ipaddr.IPv6, number], ipv4Offset: number])[] = [
  [ipaddr.IPv6.parseCIDR("::/96"), 12],
  [ipaddr.IPv6.parseCIDR("::ffff:0:0:0/96"), 12],
  [ipaddr.IPv6.parseCIDR("64:ff9b::/96"), 12],
  [ipaddr.IPv6.parseCIDR("2002::/16"), 2],
];

const embeddedIpv4 = (address: ipaddr.IPv6) => {
  const embedding = EMBEDDING_IPV6.find(([range]) => address.match(range));
  if (!embedding) {
    return null;
  }
  const [, ipv4Offset] = embedding;
  return new ipaddr.IPv4(address.toByteArray().slice(ipv4Offset, ipv4Offset + 4));
};

/** Anything but a plain IP literal to both Node and ipaddr.js (a zone id too) is blocked. */
export const isBlockedAddress = (address: string) => {
  if (isIP(address) === 0 || address.includes("%") || !ipaddr.isValid(address)) {
    return true;
  }
  const parsed = ipaddr.process(address);
  const judged = parsed instanceof ipaddr.IPv6 ? (embeddedIpv4(parsed) ?? parsed) : parsed;
  return judged.range() !== "unicast";
};
