import { afterEach, describe, expect, it } from "vitest";
import { UsageError } from "../cli-flags.ts";
import { clientAddress, peerAddress, TrustedProxies } from "./client-address.ts";
import { Harness, host, origin, sessionCookie } from "./test-harness.ts";

// The address the audit log records for a request: the connection's peer, or
// what a proxy the operator named says of it.

const client = "203.0.113.7";

describe("a peer's address", () => {
  it.each([
    ["127.0.0.1", "127.0.0.1"],
    ["::1", "::1"],
    ["2001:DB8:0:0::7", "2001:db8::7"],
    ["fe80::1%eth0", "fe80::1%eth0"],
    ["::ffff:127.0.0.1%eth0", "::ffff:127.0.0.1%eth0"],
    ["::ffff:127.0.0.1", "127.0.0.1"],
    ["::FFFF:7f00:1", "127.0.0.1"],
    ["0:0:0:0:0:ffff:127.0.0.1", "127.0.0.1"],
    ["not an address", undefined],
    [undefined, undefined],
  ])("reads %s as %s", (given, kept) => {
    expect(peerAddress(given)).toBe(kept);
  });
});

describe("a trusted proxy's option", () => {
  it.each([
    "localhost",
    "",
    "10.0.0.0/33",
    "::1/129",
    "10.0.0.0/",
    "10.0.0.0/8/8",
    "10.0.0.0/-1",
    "127.0.0.1:80",
    "::ffff:10.0.0.1",
    "::ffff:a00:1",
    "0:0:0:0:0:ffff:10.0.0.1",
    "::ffff:a00:0/104",
    "::ffff:10.0.0.0/8",
    "fe80::1%eth0",
  ])("refuses %j", (value) => {
    expect(() => new TrustedProxies(["127.0.0.1", value])).toThrow(UsageError);
  });
});

describe("a client's address", () => {
  const read = (peer: string | undefined, forwarded: string | undefined, ...proxies: string[]) =>
    clientAddress(peer, forwarded, new TrustedProxies(proxies));

  it("is the peer's, whatever is forwarded, unless the peer is a named proxy", () => {
    expect(read("127.0.0.1", client)).toBe("127.0.0.1");
    expect(read("198.51.100.1", client, "127.0.0.1", "10.0.0.0/8")).toBe("198.51.100.1");
    expect(read(undefined, client, "127.0.0.1")).toBeUndefined();
    // An IPv6 range names no IPv4 address, whatever its width.
    expect(read("198.51.100.1", client, "::1/64")).toBe("198.51.100.1");
  });

  it("is what a named proxy forwards, by address or range, IPv4 or IPv6", () => {
    expect(read("127.0.0.1", client, "127.0.0.1")).toBe(client);
    expect(read("::ffff:127.0.0.1", client, "127.0.0.1")).toBe(client);
    expect(read("10.9.8.7", client, "10.0.0.0/8")).toBe(client);
    expect(read("::1", "2001:db8::7", "::1")).toBe("2001:db8::7");
    expect(read("::1", "2001:db8::7", "0:0:0:0:0:0:0:1")).toBe("2001:db8::7");
    expect(read("127.0.0.1", `${client}, ::ffff:a00:2`, "127.0.0.1", "10.0.0.0/8")).toBe(client);
    expect(read("fd00::5", "::ffff:203.0.113.7", "fd00::/8")).toBe(client);
  });

  it("is the last entry that is no named proxy's, never what the client claims before it", () => {
    expect(read("127.0.0.1", `1.2.3.4, ${client}`, "127.0.0.1")).toBe(client);
    expect(read("127.0.0.1", `1.2.3.4,${client} , 10.0.0.2`, "127.0.0.1", "10.0.0.0/8")).toBe(
      client,
    );
    // A claim to be a proxy, from a client that is none, gains it nothing.
    expect(read("127.0.0.1", `1.2.3.4, 10.0.0.9, ${client}`, "127.0.0.1", "10.0.0.0/8")).toBe(
      client,
    );
  });

  it("is the furthest proxy's when every entry is a named proxy's", () => {
    expect(read("127.0.0.1", "10.0.0.3, 10.0.0.2", "127.0.0.1", "10.0.0.0/8")).toBe("10.0.0.3");
  });

  it("drops an entry's port", () => {
    expect(read("127.0.0.1", `${client}:4711`, "127.0.0.1")).toBe(client);
    expect(read("127.0.0.1", "[2001:db8::7]:4711", "127.0.0.1")).toBe("2001:db8::7");
    expect(read("127.0.0.1", "[2001:db8::7]", "127.0.0.1")).toBe("2001:db8::7");
  });

  it.each([undefined, "", "unknown", "_hidden", `${client},`, `${client}, nonsense`])(
    "is the proxy's when it forwards %j, reading nothing before what it cannot read",
    (forwarded) => {
      expect(read("127.0.0.1", forwarded, "127.0.0.1")).toBe("127.0.0.1");
    },
  );
});

describe("the audit log behind a proxy", () => {
  let harness: Harness | undefined;
  afterEach(() => harness?.close());

  // The address recorded for a group the operator's browser creates through
  // a proxy on the loopback, which adds the client's address.
  async function recorded(trusted: string[]): Promise<unknown> {
    const made = new Harness({ trustedProxies: new TrustedProxies(trusted) });
    harness = made;
    const response = await made.app.request(
      "/api/web/groups",
      {
        method: "POST",
        headers: {
          host,
          origin,
          cookie: `${sessionCookie}=${made.cookie}`,
          "x-csrf-token": made.csrf,
          "content-type": "application/json",
          "x-forwarded-for": `1.2.3.4, ${client}`,
        },
        body: JSON.stringify({ name: "Billing" }),
      },
      { incoming: { socket: { remoteAddress: "127.0.0.1" } } },
    );
    expect(response.status).toBeLessThan(300);
    const { event } = made.fixture.db
      .prepare("SELECT event FROM audit_events ORDER BY seq DESC LIMIT 1")
      .get() as { event: string };
    return (JSON.parse(event) as { src_endpoint: unknown }).src_endpoint;
  }

  it("records the client only once the proxy is named", async () => {
    expect(await recorded([])).toEqual({ ip: "127.0.0.1" });
    harness?.close();
    expect(await recorded(["127.0.0.1"])).toEqual({ ip: client });
  });
});
