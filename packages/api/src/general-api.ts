import { z } from "zod";

// The general API's version. Every request states in generalApiHeader the
// version its client speaks, and every answer on the general API states the
// version the server speaks. version is the one this release speaks, and the
// server serves every version from oldest to version, so a client left as it
// was keeps working when the server is upgraded. Every change to the general
// API's contract bumps version by one (CONTRIBUTING.md "The general API");
// oldest moves only by a maintainer's decision. The general API continues the
// agent API's line, which ended at 9.
export const generalApi = { version: 11, oldest: 11 } as const;

export const generalApiHeader = "Agention-API";

// A version as generalApiHeader carries it: a positive integer written without
// leading zeros, read whole, however many digits it has, so a version above
// any this release knows compares as above it. A request stating none is
// refused before this reads it, with the versions the server serves.
export const generalApiVersion = z
  .string()
  .regex(/^[1-9][0-9]*$/, "must be a positive integer, written without leading zeros")
  .transform((digits) => BigInt(digits));
