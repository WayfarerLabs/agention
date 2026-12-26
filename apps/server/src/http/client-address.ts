import type { HttpBindings } from "@hono/node-server";
import type { MiddlewareHandler } from "hono";
import { BlockList, isIP, SocketAddress } from "node:net";
import { UsageError } from "../cli-flags.ts";

// The longest address an origin keeps, which OCSF 1.9.0's ip_t allows.
const maxAddress = 40;

// peerAddress normalizes an address for the audit log and for matching the
// trusted proxies: an IPv6 address to its one shortest spelling, an
// IPv4-mapped one, however it is spelled, to its IPv4 form, as a dual-stack
// socket reports an IPv4 peer, and anything that is not an address or is too
// long to keep to none. An address with a zone keeps it.
export function peerAddress(address: string | undefined): string | undefined {
  if (address === undefined || isIP(address) === 0) {
    return undefined;
  }
  const spelled =
    isIP(address) === 6 && !address.includes("%")
      ? new SocketAddress({ address, family: "ipv6" }).address
      : address;
  const ip = spelled.replace(/^::ffff:(?=\d+\.)/, "");
  return ip.length > maxAddress ? undefined : ip;
}

// TrustedProxies are the addresses of the proxies the operator named. Each
// family has a list of its own, since one BlockList would match every IPv4
// address, as its mapped form, against an IPv6 range such as ::1/64.
export class TrustedProxies {
  readonly #lists = { 4: new BlockList(), 6: new BlockList() };

  // Each value is an IP address, or a range of them as address/prefix. Names
  // are refused, so what is trusted never depends on name resolution, and so
  // are the forms no peer's address is matched in: a zone, and an IPv4
  // address mapped to IPv6.
  constructor(values: readonly string[] = []) {
    for (const value of values) {
      const [, address = "", prefix] = /^([^/%]+)(?:\/(\d{1,3}))?$/.exec(value) ?? [];
      const family = isIP(address);
      const bits = family === 6 ? 128 : 32;
      if (
        family === 0 ||
        isIP(peerAddress(address) ?? "") !== family ||
        Number(prefix ?? bits) > bits
      ) {
        throw new UsageError(
          `--trusted-proxy ${JSON.stringify(value)} must be an IP address or a range, such as ` +
            "127.0.0.1 or 10.0.0.0/8",
        );
      }
      const type = family === 6 ? "ipv6" : "ipv4";
      this.#lists[family as 4 | 6].addSubnet(address, Number(prefix ?? bits), type);
    }
  }

  // has takes an address as peerAddress gives it.
  has(address: string): boolean {
    return isIP(address) === 6
      ? this.#lists[6].check(address, "ipv6")
      : this.#lists[4].check(address, "ipv4");
  }
}

// forwardedAddress reads one entry of X-Forwarded-For: an address, with a
// port when the proxy adds one, as Azure Application Gateway does, IPv6 then
// in brackets.
function forwardedAddress(entry: string): string | undefined {
  const [, bracketed, v4] = /^(?:\[([^\]]+)\](?::\d+)?|([\d.]+):\d+)$/.exec(entry) ?? [];
  return peerAddress(bracketed ?? v4 ?? entry);
}

// clientAddress is the address the audit log records for a request: the
// connection's peer, unless that is a trusted proxy. Then it follows
// X-Forwarded-For from its end, where each proxy adds the address it was
// reached from, back to the first that is not a trusted proxy's. What stands
// before that one is the client's own claim and is never read. An entry that
// is no address ends the walk at the proxy that sent it, the last address
// known.
export function clientAddress(
  peer: string | undefined,
  forwardedFor: string | undefined,
  proxies: TrustedProxies,
): string | undefined {
  let address = peerAddress(peer);
  const entries = forwardedFor?.split(",") ?? [];
  while (address !== undefined && proxies.has(address)) {
    const next = forwardedAddress(entries.pop()?.trim() ?? "");
    if (next === undefined) {
      break;
    }
    address = next;
  }
  return address;
}

// readClientAddress keeps each request's client address for requestOrigin.
export function readClientAddress(proxies: TrustedProxies): MiddlewareHandler {
  return (c, next) => {
    const peer = (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket.remoteAddress;
    c.set("clientAddress", clientAddress(peer, c.req.header("x-forwarded-for"), proxies));
    return next();
  };
}
