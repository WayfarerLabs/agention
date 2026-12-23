import { invalidInputBody, unknownField } from "@wayfarerlabs/agention-api";
import type { Context } from "hono";
import { ApiError } from "../errors.ts";

// Every route reads its input, path, query and body alike, through the shared
// schemas, so a request breaking a bound fails as invalid_input before any
// operation runs, naming the input at fault.

// The part of a zod schema the routes use.
export interface Schema<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: Parameters<typeof invalidInputBody>[0] };
}

type CheckedSchema<T> = Schema<T> & Parameters<typeof unknownField>[0];

export function parse<T>(schema: Schema<T>, value: unknown, prefix?: string): T {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  const { error } = invalidInputBody(result.error);
  const field = [prefix, error.field].filter((part) => part !== undefined).join(".");
  throw new ApiError("invalid_input", error.message, field === "" ? {} : { field });
}

function throwUnknown(name: string, what: "query parameter" | "field"): never {
  throw new ApiError(
    "invalid_input",
    name === "" ? `unknown ${what}` : `is not a ${what} this operation takes`,
    name === "" ? {} : { field: name },
  );
}

// refuseQuery refuses any query parameter on an operation that takes none,
// reading searchParams directly so unnamed parameters such as ?=1 are refused
// too (Hono's c.req.queries() skips empty keys).
export function refuseQuery(c: Context): void {
  for (const key of new URL(c.req.url).searchParams.keys()) {
    throwUnknown(key, "query parameter");
  }
}

// refuseBody refuses any non-empty request body on an operation that takes none.
export async function refuseBody(c: Context): Promise<void> {
  const length = c.req.header("content-length");
  if (length !== undefined && Number(length) > 0) {
    throw new ApiError("invalid_input", "this operation takes no body");
  }
  if (c.req.raw.body === null) {
    return;
  }
  let bytes: ArrayBuffer;
  try {
    bytes = await c.req.arrayBuffer();
  } catch {
    throw new ApiError("invalid_input", "the body could not be read");
  }
  if (bytes.byteLength > 0) {
    throw new ApiError("invalid_input", "this operation takes no body");
  }
}

// parseQuery reads the query string: a parameter given once as its text, and
// one given several times, as a filter of several values is, as the list of
// them, which a schema that takes one value refuses. An unknown parameter
// (including an unnamed ?=value parameter) is refused as invalid_input rather
// than ignored.
export function parseQuery<T>(c: Context, schema: CheckedSchema<T>): T {
  if (new URL(c.req.url).searchParams.has("")) {
    throwUnknown("", "query parameter");
  }
  const values = Object.entries(c.req.queries()).map(([key, all]) => [
    key,
    all?.length === 1 ? all[0] : all,
  ]);
  const raw = Object.fromEntries(values);
  const unknown = unknownField(schema, raw);
  if (unknown !== undefined) {
    throwUnknown(unknown, "query parameter");
  }
  return parse(schema, raw);
}

// The decoder for request bodies, which refuses bytes that are not UTF-8
// rather than replacing them, and keeps a byte order mark for JSON to refuse.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// parseBody reads a JSON body. Its size was bounded before the route ran. An
// unknown field at any depth is refused as invalid_input unless allowUnknown
// is set (for browser-owned WebAuthn and PushSubscription payloads).
export async function parseBody<T>(
  c: Context,
  schema: CheckedSchema<T>,
  options: { allowUnknown?: boolean } = {},
): Promise<T> {
  const type = c.req.header("content-type") ?? "";
  if (!/^application\/json(;|$)/i.test(type)) {
    throw new ApiError("invalid_input", "send the body as application/json");
  }
  let text: string;
  try {
    text = utf8.decode(await c.req.arrayBuffer());
  } catch {
    throw new ApiError("invalid_input", "the body is not valid UTF-8");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ApiError("invalid_input", "the body is not valid JSON");
  }
  if (options.allowUnknown !== true) {
    const unknown = unknownField(schema, value);
    if (unknown !== undefined) {
      throwUnknown(unknown, "field");
    }
  }
  return parse(schema, value);
}
