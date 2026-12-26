import type { Context } from "hono";
import { routePath } from "hono/route";
import type { RequestOrigin } from "../identity.ts";

// The longest user agent an origin keeps, in UTF-16 code units.
export const maxUserAgent = 256;

// boundedUserAgent cuts a user agent to maxUserAgent code units, never
// splitting a surrogate pair.
export function boundedUserAgent(userAgent: string | undefined): string | undefined {
  if (userAgent === undefined || userAgent.length <= maxUserAgent) {
    return userAgent;
  }
  const last = userAgent.charCodeAt(maxUserAgent - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;
  return userAgent.slice(0, splitsPair ? maxUserAgent - 1 : maxUserAgent);
}

// requestOrigin reads where a request came from, for the identity a mount
// builds: the client's address (readClientAddress), none for a request
// answered in process, the user agent, the method, the routed path, and the
// pattern of the route handling it, which is what a failure records in place
// of the path the client chose, and, on the general API, the version the
// request states, which requireGeneralApi checked before any route ran. It
// runs in the route's handler, or middleware declared with the route, where
// the pattern is the route's own, with the mount and the server's origin.
export function requestOrigin(
  c: Context,
  service: RequestOrigin["service"],
  serverOrigin: string,
): RequestOrigin {
  const method = c.req.method;
  return {
    ip: c.get("clientAddress") as string | undefined,
    userAgent: boundedUserAgent(c.req.header("user-agent")),
    method: method === "GET" || method === "HEAD" ? method : "POST",
    path: c.req.path,
    route: routePath(c),
    service,
    serverOrigin,
    ...(service === "api"
      ? { generalApiVersion: c.get("generalApiVersion") as number | undefined }
      : {}),
  };
}
