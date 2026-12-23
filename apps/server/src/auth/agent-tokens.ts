import {
  type BoundTokenClaims,
  boundTokenClaims,
  type PublicKey,
  publicKey,
} from "@wayfarerlabs/agention-api";
import { compactVerify, decodeProtectedHeader, importJWK } from "jose";
import type { Database } from "../database/database.ts";
import { agentUnauthenticated, ApiError, unapprovedKey, unauthenticated } from "../errors.ts";
import { type Identity, identityForRegistration, type RequestOrigin } from "../identity.ts";
import { findRegistrationByKey } from "../store/index.ts";

// Agents authenticate every request with a token they mint themselves: a
// compact JWS signed with the session's Ed25519 key, whose header names the
// key (kid, the base64url public key) and whose claims bind it to the
// general API's audience (aud) and to the one request it was made for (htm,
// htu) for a few minutes (exp). The server issues and stores no token; it
// checks each one against the public key it was registered with. Each
// refusal names what to fix: the key, the token or the clock.

// A token may expire at most this far ahead of the server's clock: the bridge
// asks for two minutes, so the agent machine's clock may be up to 120
// seconds behind the server's or 180 seconds ahead.
export const maxTokenLifetime = 300_000;

// What a token must be made for: the general API's audience and the request
// it arrived on, its method and its URL without the query, which a token
// names as htm and htu.
export interface TokenBinding {
  audience: string;
  request: { method: string; url: string };
}

// keyIdOf reads the token from an Authorization header and returns the key its
// header names, after checking the shape and that it claims EdDSA.
function keyIdOf(authorization: string | undefined): { token: string; kid: PublicKey } {
  const token = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(authorization ?? "")?.[1];
  if (token === undefined) {
    throw unauthenticated("the request needs an agent token as Authorization: Bearer");
  }
  let header: { alg?: unknown; kid?: unknown };
  try {
    header = decodeProtectedHeader(token);
  } catch {
    throw unauthenticated("the agent token is not a compact JWS");
  }
  if (header.alg !== "EdDSA") {
    throw unauthenticated("the agent token must be signed with EdDSA");
  }
  const kid = publicKey.safeParse(header.kid);
  if (!kid.success) {
    throw unauthenticated("the agent token's kid must be its base64url Ed25519 public key");
  }
  return { token, kid: kid.data };
}

// signedPayload checks the token's signature against the public key and
// answers its claims as text.
async function signedPayload(token: string, key: PublicKey): Promise<string> {
  let payload: Uint8Array;
  try {
    const verifier = await importJWK({ kty: "OKP", crv: "Ed25519", x: key }, "EdDSA");
    ({ payload } = await compactVerify(token, verifier, { algorithms: ["EdDSA"] }));
  } catch {
    throw unauthenticated("the agent token is not signed by the key its kid names");
  }
  return new TextDecoder().decode(payload);
}

// inLifetime says whether a token's exp, in seconds, is after now and at most
// maxTokenLifetime ahead of it.
function inLifetime(exp: number, now: number): boolean {
  const expires = exp * 1000;
  return expires > now && expires <= now + maxTokenLifetime;
}

// verifySignedBy checks the token's signature against the public key and its
// claims against the binding and the clock.
async function verifySignedBy(
  token: string,
  key: PublicKey,
  binding: TokenBinding,
  now: number,
): Promise<void> {
  const claims = boundClaims(await signedPayload(token, key), binding);
  if (claims.aud !== binding.audience) {
    throw unauthenticated(
      `the agent token is for another audience; this server's general API takes ` +
        `tokens for ${binding.audience}`,
    );
  }
  if (!inLifetime(claims.exp, now)) {
    throw unauthenticated(
      "the agent token has expired or expires more than five minutes ahead; " +
        "check the agent machine's clock",
    );
  }
}

// boundClaims reads a token's claims, which must name the request it arrived
// on.
function boundClaims(decoded: string, binding: TokenBinding): BoundTokenClaims {
  let claims;
  try {
    claims = boundTokenClaims.parse(JSON.parse(decoded));
  } catch {
    throw unauthenticated(
      "the agent token's claims need aud, htm and htu, strings, and exp, a number",
    );
  }
  if (claims.htm !== binding.request.method || claims.htu !== binding.request.url) {
    throw unauthenticated(
      `the agent token was made for another request; this one is ` +
        `${binding.request.method} ${binding.request.url}`,
    );
  }
  return claims;
}

// verifyRegistrationToken authenticates a registration request: the token must
// be signed by the key it names, which may be one the server has never seen,
// and made as the binding says. It returns that key.
export async function verifyRegistrationToken(
  authorization: string | undefined,
  binding: TokenBinding,
  now: number,
): Promise<PublicKey> {
  const { token, kid } = keyIdOf(authorization);
  await verifySignedBy(token, kid, binding, now);
  return kid;
}

// authenticateAgent authenticates a request on a session: the token's key must
// belong to an approved registration, whose session the identity reaches. The
// identity carries the request it arrived as. The
// operation's transaction confirms the registration is still approved. Its
// refusals also tell the agent to call register, which reports what the
// operator still has to do.
export async function authenticateAgent(
  db: Database,
  authorization: string | undefined,
  binding: TokenBinding,
  now: number,
  request: RequestOrigin,
): Promise<{ identity: Identity; publicKey: PublicKey }> {
  try {
    const { token, kid } = keyIdOf(authorization);
    const registration = findRegistrationByKey(db, kid);
    if (registration === undefined) {
      throw unapprovedKey(undefined);
    }
    await verifySignedBy(token, kid, binding, now);
    const identity =
      registration.status === "approved"
        ? identityForRegistration(db, registration.id, request)
        : undefined;
    if (identity === undefined) {
      // One past its expiry is expired, which its row does not say.
      const expired = registration.status === "pending" && registration.expires_at <= now;
      throw unapprovedKey(expired ? "expired" : registration.status, request.generalApiVersion);
    }
    return { identity, publicKey: kid };
  } catch (error) {
    if (error instanceof ApiError && error.code === "unauthenticated") {
      throw agentUnauthenticated(error);
    }
    throw error;
  }
}

// approvedSigner answers the approved registration whose key signed a token
// made as the binding says, or undefined for any other request: no token, one
// it cannot read, an unknown key or one whose registration is not approved,
// a key admit turns away, or a token that does not verify. It never throws
// on the request's account. It looks the key up before it verifies the
// signature, so a token naming a key no approved registration holds costs one
// indexed lookup, and asks admit, with the key, before verifying too.
export async function approvedSigner(
  db: Database,
  authorization: string | undefined,
  binding: TokenBinding,
  now: number,
  admit: (key: PublicKey) => boolean,
): Promise<number | undefined> {
  return approvedSignerOf(db, authorization, admit, (token, key) =>
    verifySignedBy(token, key, binding, now).then(
      () => true,
      () => false,
    ),
  );
}

// approvedRetiredSigner answers, as approvedSigner does, the approved
// registration whose key signed a token as every bridge released before the
// general API made one for the agent API: aud the server's origin, exactly,
// and exp within maxTokenLifetime of now, naming no request.
export async function approvedRetiredSigner(
  db: Database,
  authorization: string | undefined,
  origin: string,
  now: number,
  admit: (key: PublicKey) => boolean,
): Promise<number | undefined> {
  return approvedSignerOf(db, authorization, admit, async (token, key) => {
    try {
      const claims = JSON.parse(await signedPayload(token, key)) as {
        aud?: unknown;
        exp?: unknown;
      };
      return claims.aud === origin && typeof claims.exp === "number" && inLifetime(claims.exp, now);
    } catch {
      return false;
    }
  });
}

// approvedSignerOf reads the key a token names, finds its approved
// registration, asks admit, and only then asks verify whether the token
// holds.
async function approvedSignerOf(
  db: Database,
  authorization: string | undefined,
  admit: (key: PublicKey) => boolean,
  verify: (token: string, key: PublicKey) => Promise<boolean>,
): Promise<number | undefined> {
  let named: { token: string; kid: PublicKey };
  try {
    named = keyIdOf(authorization);
  } catch {
    return undefined;
  }
  const registration = findRegistrationByKey(db, named.kid);
  if (registration?.status !== "approved" || !admit(named.kid)) {
    return undefined;
  }
  return (await verify(named.token, named.kid)) ? registration.id : undefined;
}
