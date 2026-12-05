import type { ErrorBody } from "@wayfarerlabs/agention-api";
import { z } from "zod";

// unknownField finds a field in a tool's arguments that its schema does not
// know, at any depth, and names it as a dotted path. The API's schemas drop
// fields they do not know, so a server keeps working with a newer bridge;
// a tool refuses them instead, so a misspelled field never goes missing
// silently. Only objects and lists are looked into: what else a schema
// holds carries no fields.
export function unknownField(
  schema: z.ZodType,
  value: unknown,
  path: readonly (string | number)[] = [],
): string | undefined {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return unknownField(schema.unwrap() as z.ZodType, value, path);
  }
  if (schema instanceof z.ZodPipe) {
    return (
      unknownField(schema.in as z.ZodType, value, path) ??
      unknownField(schema.out as z.ZodType, value, path)
    );
  }
  if (schema instanceof z.ZodArray) {
    if (!Array.isArray(value)) {
      return undefined;
    }
    for (const [index, element] of value.entries()) {
      const found = unknownField(schema.element as z.ZodType, element, [...path, index]);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (schema instanceof z.ZodObject) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return undefined;
    }
    const { shape } = schema;
    for (const [key, held] of Object.entries(value)) {
      const found = Object.hasOwn(shape, key)
        ? unknownField(shape[key] as z.ZodType, held, [...path, key])
        : [...path, key].join(".");
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  return undefined;
}

// unknownFieldBody is the refusal of an unknown field, in the API's error
// shape.
export function unknownFieldBody(field: string): ErrorBody {
  return {
    error: { code: "invalid_input", message: "is not a field this tool takes", field },
  };
}
