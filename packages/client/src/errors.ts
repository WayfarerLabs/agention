import type { ErrorBody, ErrorCode } from "@wayfarerlabs/agention-api";

// A call fails in one of two ways. ApiFailure is an answer in the API's error
// shape: one the server gave, or one a program gives in the server's terms
// because it can tell what the server would say. ClientError is a problem
// with the program's settings or with reaching the server, which the API has
// no code for.

export class ApiFailure extends Error {
  override name = "ApiFailure";
  readonly body: ErrorBody;
  // The HTTP status the server sent it with; absent when a program made it.
  readonly status: number | undefined;

  constructor(body: ErrorBody, status?: number) {
    super(body.error.message);
    this.body = body;
    this.status = status;
  }

  static of(code: ErrorCode, message: string, field?: string): ApiFailure {
    return new ApiFailure({
      error: { code, message, ...(field === undefined ? {} : { field }) },
    });
  }
}

// What fixes a ClientError, which decides how a program words it:
export type ClientErrorKind =
  // A setting the program was started with.
  | "setting"
  // The server, or the way to it.
  | "server"
  // The server, which is older than the program. fix is empty, since only the
  // program knows its own release.
  | "server_older"
  // Nothing certain: the same call may succeed later.
  | "retry"
  // Nothing: the caller cancelled the call.
  | "cancelled";

export interface ClientErrorOptions {
  // The setting to look at when the server itself is fine.
  setting?: "AGENTION_URL" | "AGENTION_CONNECT";
  // Whether the server may answer the same call later with nothing changed
  // but time, as once it has started again.
  transient?: boolean;
  // Whether it is certain that the server did not act on the call: it was
  // never sent, or was refused.
  notActedOn?: boolean;
}

// ClientError carries what went wrong, as a sentence without its period, and
// what fixes it, as an instruction in the same form. Each program words the
// sentence around the two for whoever reads it.
export class ClientError extends Error {
  override name = "ClientError";
  readonly kind: ClientErrorKind;
  readonly problem: string;
  readonly fix: string;
  readonly setting: ClientErrorOptions["setting"];
  readonly transient: boolean;
  readonly notActedOn: boolean;

  constructor(
    kind: ClientErrorKind,
    problem: string,
    fix: string,
    options: ClientErrorOptions = {},
  ) {
    super(fix === "" ? problem : `${problem}; ${fix}`);
    this.kind = kind;
    this.problem = problem;
    this.fix = fix;
    this.setting = options.setting;
    this.transient = options.transient ?? false;
    this.notActedOn = options.notActedOn ?? false;
  }
}

// AnswerTooLargeError is a ClientError raised when a non-file HTTP answer
// exceeds the raw response size bound, so a paginated read can ask for a
// smaller page before failing.
export class AnswerTooLargeError extends ClientError {
  override name = "AnswerTooLargeError";
}

// isTransient says whether a failed call may succeed later with nothing
// changed but time: the server could not be reached, did not answer in time,
// failed, or asked for fewer requests.
export function isTransient(error: unknown): boolean {
  if (error instanceof ApiFailure) {
    return (error.status ?? 0) >= 500 || error.body.error.code === "rate_limited";
  }
  return error instanceof ClientError && error.transient;
}

// mayHaveLanded says whether a write that failed so may have been made all the
// same: anything but the server's refusal, or a failure certain to have come
// before it acted.
export function mayHaveLanded(error: unknown): boolean {
  if (error instanceof ApiFailure) {
    return (error.status ?? 0) >= 500;
  }
  return error instanceof ClientError && !error.notActedOn;
}

// detailOf names a failure of Node's, such as a file's or a connection's, by
// its code, else its message, for a message to give in brackets.
export function detailOf(error: unknown): string {
  const failure = error as { code?: unknown; message?: unknown };
  return String(failure.code ?? failure.message);
}
