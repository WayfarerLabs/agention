import type { Credential } from "@wayfarerlabs/agention-client";
import { SignJWT } from "jose";
import type { SessionKey } from "./key-file.ts";

// How long a token the bridge mints stays valid. The server accepts a token
// until it expires and refuses one expiring more than five minutes ahead of
// its clock, so the agent machine's clock may be up to 120 seconds behind the
// server's or 180 seconds ahead.
export const tokenLifetimeSeconds = 120;

// sessionCredential authorizes each request with a token minted for it: a
// compact JWS signed with the session's key, naming the key, made for the
// general API at the server's origin and for this request alone, its method
// as htm and its URL without the query as htu, the path exactly as the
// request sends it, for two minutes. clock tells the time in Unix
// milliseconds.
export function sessionCredential(key: SessionKey, clock: () => number): Credential {
  return async ({ method, url }) => {
    const token = await new SignJWT({ htm: method, htu: `${url.origin}${url.pathname}` })
      .setProtectedHeader({ alg: "EdDSA", kid: key.publicKey })
      .setAudience(`${url.origin}/api/`)
      .setExpirationTime(Math.floor(clock() / 1000) + tokenLifetimeSeconds)
      .sign(key.privateKey);
    return `Bearer ${token}`;
  };
}
