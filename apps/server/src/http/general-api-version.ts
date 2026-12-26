import { generalApi, generalApiHeader, generalApiVersion } from "@wayfarerlabs/agention-api";
import type { MiddlewareHandler } from "hono";
import { ApiError, unauthenticated } from "../errors.ts";
import { isAgentApiPath } from "./agent-api-retired.ts";
import { parse } from "./input.ts";
import type { RefusedVersions } from "./refused-versions.ts";

// The general API's version, as its mount speaks it: every answer states the
// version this server speaks, and a request must state one it serves, or it
// is refused before anything else reads it, but for the headers that tell
// which session's bridge stated a version the server does not serve. It
// serves every version from oldest to its own (generalApi), and an answer to
// a version older than one that added a field leaves the field out, as the
// operation declares (olderAnswer in operations.ts; CONTRIBUTING.md "The
// general API"). An addition that is whole rows rather than a field, as test
// threads are, or a field that many operations' answers or their refusals
// carry, as an ask's type is, the store leaves out instead: the request's
// version reaches it on its identity's origin, and generalApiAddedIn names
// what each version added.

// The variables the general API's routes read from its checks: the version
// the request states, which requireGeneralApi has checked the server serves.
export interface GeneralApiEnv {
  Variables: { generalApiVersion: number };
}

// The versions this server serves, in words: "version 10", or "versions 10
// to 11".
// Read as numbers, since the two constants may be equal in one release and
// not in another.
const served: { oldest: number; version: number } = generalApi;
export const servedGeneralApiVersions: string =
  served.oldest === served.version
    ? `version ${served.version}`
    : `versions ${served.oldest} to ${served.version}`;

// isGeneralApiPath says whether a path is the general API's: /api itself or
// under /api/, but for the web mount's and the agent API's place, which
// stays reserved for the refusal to bridges released before the general API.
// A path that only starts with the letters, such as /apiary, is the web
// UI's.
export function isGeneralApiPath(path: string): boolean {
  const first = /^\/api(?:$|\/([^/]*))/.exec(path);
  return first !== null && first[1] !== "web" && !isAgentApiPath(path);
}

// stateGeneralApiVersion states this server's version on every answer of the
// general API, its refusals included, once the answer is made.
export const stateGeneralApiVersion: MiddlewareHandler = async (c, next) => {
  await next();
  if (isGeneralApiPath(c.req.path)) {
    c.res.headers.set(generalApiHeader, String(generalApi.version));
  }
};

// The operator API's place, which the general API replaced. A request there is
// told where its operations went.
const operatorApiPath = /^\/api\/operator(?:\/|$)/;

// requireGeneralApi refuses, on the general API's paths and before anything
// else reads the request: one to the operator API, which is no longer served,
// telling its client where to go; one stating no version of the general API,
// or one this server does not serve; and one carrying a cookie, so a
// browser's sign-in never works here. Anyone who reaches the server can read
// a refusal, so it names the versions the server serves, never its release.
// Before it refuses a version it does not serve, it records that version on
// the session whose approved key signed the request, if one did (refused):
// the refusal stays as it is. A request it lets through carries the version
// it states, as generalApiVersion, for the routes to read.
export const requireGeneralApi =
  (refused: RefusedVersions): MiddlewareHandler<GeneralApiEnv> =>
  async (c, next) => {
    if (!isGeneralApiPath(c.req.path)) {
      return next();
    }
    if (operatorApiPath.test(c.req.path)) {
      throw new ApiError(
        "unsupported_version",
        "The operator API is no longer served: call the general API at /api/ instead, with the " +
          `header ${generalApiHeader}: ${generalApi.version}. Each operator API operation keeps its ` +
          "name, path and scope there; the general API's guide maps what changed.",
      );
    }
    const stated = c.req.header(generalApiHeader);
    const served = `This server serves ${servedGeneralApiVersions} of the general API`;
    if (stated === undefined) {
      throw new ApiError(
        "unsupported_version",
        `${served}, and the request states none: send the header ${generalApiHeader} with the ` +
          "version the client speaks.",
      );
    }
    const version = parse(generalApiVersion, stated, generalApiHeader);
    if (version > generalApi.version) {
      await refused.general(c, version);
      throw new ApiError(
        "unsupported_version",
        `${served}, and the request states version ${version}: upgrade the Agention server to a ` +
          "release that serves it, or use a client that speaks a version it serves.",
      );
    }
    if (version < generalApi.oldest) {
      await refused.general(c, version);
      throw new ApiError(
        "unsupported_version",
        `${served}, and the request states version ${version}: update the client to one that ` +
          "speaks a version the server serves.",
      );
    }
    if (c.req.header("cookie") !== undefined) {
      throw unauthenticated(
        "the general API does not accept cookies; send an API key or a signed request",
      );
    }
    // A served version is at most the server's own, so it fits a number.
    c.set("generalApiVersion", Number(version));
    return next();
  };
