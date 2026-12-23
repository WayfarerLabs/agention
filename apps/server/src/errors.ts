import {
  type ErrorBody,
  type ErrorCode,
  generalApi,
  generalApiAddedIn,
  type Message,
  type RegistrationStatus,
  type Scope,
} from "@wayfarerlabs/agention-api";

// A refusal of an API key the server found, which the audit log records under
// the key and a fixed code: revoked, expired, lacking a scope, or refused by
// the authorization policy.
export interface KeyRefusal {
  key: number;
  code: "key_revoked" | "key_expired" | "scope" | "policy";
}

// ApiError is a failure the API reports to its caller in the shared error
// shape. Anything else that escapes an operation is an internal error, whose
// details go only to the server log. A refusal of a known key carries the key
// and why, for the audit log; no answer ever shows them. A stale refusal
// carries the messages its writer missed, as the general API answers them, or,
// refusing except, the threads it names that the filters do not keep. The
// refusal of an unconfirmed shortening of the audit log's retention carries
// how many events it would remove, and an insufficient_scope refusal for a
// missing scope carries the scope. The refusal of an agent's key that is not
// approved carries its registration's status.
export class ApiError extends Error {
  override name = "ApiError";
  readonly code: ErrorCode;
  readonly field: string | undefined;
  readonly missed: Message[] | undefined;
  readonly unmatched: number[] | undefined;
  readonly wouldRemove: number | undefined;
  readonly scope: Scope | undefined;
  readonly registration: RegistrationStatus | undefined;
  readonly refusal: KeyRefusal | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    details: {
      field?: string | undefined;
      missed?: Message[];
      unmatched?: number[];
      wouldRemove?: number;
      scope?: Scope | undefined;
      registration?: RegistrationStatus | undefined;
      refusal?: KeyRefusal | undefined;
    } = {},
  ) {
    super(message);
    this.code = code;
    this.field = details.field;
    this.missed = details.missed;
    this.unmatched = details.unmatched;
    this.wouldRemove = details.wouldRemove;
    this.scope = details.scope;
    this.registration = details.registration;
    this.refusal = details.refusal;
  }

  toBody(): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.field === undefined ? {} : { field: this.field }),
        ...(this.missed === undefined ? {} : { missed: this.missed }),
        ...(this.unmatched === undefined ? {} : { unmatched: this.unmatched }),
        ...(this.wouldRemove === undefined ? {} : { would_remove: this.wouldRemove }),
        ...(this.scope === undefined ? {} : { scope: this.scope }),
        ...(this.registration === undefined ? {} : { registration: this.registration }),
      },
    };
  }
}

export function invalidInput(field: string | undefined, message: string): ApiError {
  return new ApiError("invalid_input", message, field === undefined ? {} : { field });
}

export function notFound(field?: string): ApiError {
  return new ApiError("not_found", "not found", { field });
}

// insufficientScope refuses a call the caller's credential cannot make,
// naming the scope that would grant it when a scope is what it lacks.
export function insufficientScope(
  message: string,
  details: { field?: string | undefined; scope?: Scope; refusal?: KeyRefusal | undefined },
): ApiError {
  return new ApiError("insufficient_scope", message, details);
}

// authenticateHeader is the WWW-Authenticate challenge an error is answered
// with, if any: an insufficient_scope refusal's, which names the scope when
// the error does (RFC 6750, section 3).
export function authenticateHeader(error: ApiError): string | undefined {
  if (error.code !== "insufficient_scope") {
    return undefined;
  }
  return error.scope === undefined
    ? 'Bearer error="insufficient_scope"'
    : `Bearer error="insufficient_scope", scope="${error.scope}"`;
}

export function notAllowed(field: string | undefined, message: string): ApiError {
  return new ApiError("not_allowed", message, field === undefined ? {} : { field });
}

export function unauthenticated(
  message = "the credential is not valid",
  refusal?: KeyRefusal,
): ApiError {
  return new ApiError("unauthenticated", message, { refusal });
}

// unapprovedKey refuses an agent's key that acts for no session: no
// registration has it, or its registration has a status other than approved,
// which the refusal carries for a request whose version of the general API has
// it (generalApiAddedIn). Both places that refuse such a key do it this way.
export function unapprovedKey(
  status: RegistrationStatus | undefined,
  version: number = generalApi.version,
): ApiError {
  return new ApiError(
    "unauthenticated",
    status === undefined
      ? "the agent token's key is not registered"
      : `the key's registration is ${status}, not approved`,
    version >= generalApiAddedIn.refusedRegistration ? { registration: status } : {},
  );
}

// apiKeyUnauthenticated refuses a bearer of an API key's form, whatever is
// wrong with it: unknown, revoked or expired. It never says which, so the
// refusal tells no one whether a key ever existed; a revoked or expired key
// the server found carries its refusal for the audit log alone. A bearer of
// neither a key's form nor a signed request's is refused before, by the
// general API's bearerVerifier.
export function apiKeyUnauthenticated(
  refusal?: KeyRefusal & { code: "key_revoked" | "key_expired" },
): ApiError {
  return unauthenticated(
    "the API key is not valid: check it, or create a new one in Agention's Settings",
    refusal,
  );
}

// agentUnauthenticated is a refusal of an agent's credential that also tells
// the agent to call register, which reports what the operator still has to do.
export function agentUnauthenticated({ message, registration }: ApiError): ApiError {
  return new ApiError(
    "unauthenticated",
    `${message}; call register to check this session's registration`,
    { registration },
  );
}
