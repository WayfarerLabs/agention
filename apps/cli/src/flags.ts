import { requestId, sequence, threadId } from "@wayfarerlabs/agention-api";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { Io } from "./command.ts";

// A command-line mistake, reported as a usage error.
export class UsageError extends Error {}

type Value = string | boolean | (string | boolean)[] | undefined;

// Flags reads a command's options from what parseArgs found, which already
// refused any the command does not take.
export class Flags {
  readonly #values: Record<string, Value>;

  constructor(values: Record<string, Value>) {
    this.#values = values;
  }

  on(name: string): boolean {
    return this.#values[name] === true;
  }

  text(name: string): string | undefined {
    return this.#values[name] as string | undefined;
  }

  // all gives every value of an option that repeats.
  all(name: string): string[] {
    return (this.#values[name] as string[] | undefined) ?? [];
  }

  required(name: string): string {
    const value = this.text(name);
    if (value === undefined) {
      throw new UsageError(`--${name} is required`);
    }
    return value;
  }

  number(name: string): number | undefined {
    const value = this.text(name);
    return value === undefined ? undefined : wholeNumber(`--${name}`, value);
  }

  requiredNumber(name: string): number {
    return wholeNumber(`--${name}`, this.required(name));
  }

  // checked gives an option's value once the API's own schema for it accepts
  // it, so a mistake is told before anything is sent.
  checked<T extends z.ZodType>(name: string, schema: T): z.output<T> | undefined {
    const value = this.#values[name];
    return value === undefined ? undefined : checked(name, schema, value);
  }

  // requestId is the id that makes a write safe to repeat: the caller's, or
  // a new one.
  requestId(): string {
    return this.checked("request-id", requestId) ?? `cli-${randomUUID()}`;
  }

  // written gives the text of options that take "-" for standard input, which
  // only one of them can read, each checked by its schema. The line break that
  // ends a piped text is not part of it.
  async written<S extends Record<string, z.ZodType<string>>>(
    io: Io,
    schemas: S,
  ): Promise<{ [name in keyof S]?: string }> {
    const names = Object.keys(schemas) as (keyof S & string)[];
    const piped = names.filter((name) => this.text(name) === "-");
    if (piped.length > 1) {
      throw new UsageError(
        `only one of ${piped.map((name) => `--${name}`).join(" and ")} can be -`,
      );
    }
    const texts: { [name in keyof S]?: string } = {};
    for (const name of names) {
      const value = this.text(name);
      if (value === undefined) {
        continue;
      }
      const text = value === "-" ? (await readAll(io)).replace(/\r?\n$/, "") : value;
      texts[name] = checked(name, schemas[name] as z.ZodType<string>, text);
    }
    return texts;
  }
}

function checked<T extends z.ZodType>(name: string, schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new UsageError(`--${name}: ${parsed.error.issues[0]?.message}`);
  }
  return parsed.data;
}

// readAll reads standard input to its end, or until the run is interrupted.
export async function readAll({ stdin, interrupted }: Io): Promise<string> {
  interrupted.throwIfAborted();
  const read = async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of stdin) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
  };
  return Promise.race([
    read(),
    new Promise<never>((_, reject) => {
      const stop = () => reject(interrupted.reason as Error);
      interrupted.addEventListener("abort", stop, { once: true });
    }),
  ]);
}

export function wholeNumber(what: string, value: string): number {
  const number = sequence.safeParse(/^\d+$/.test(value) ? Number(value) : undefined);
  if (!number.success) {
    throw new UsageError(`${what} must be a whole number`);
  }
  return number.data;
}

// threadNumber reads a thread's number, with or without the # it is written
// with.
export function threadNumber(value: string): number {
  const id = threadId.safeParse(/^#?\d+$/.test(value) ? Number(value.replace("#", "")) : undefined);
  if (!id.success) {
    throw new UsageError("a thread is named by its number, such as 123");
  }
  return id.data;
}
