import { z } from "zod";

// unknownField finds a field in an input that its schema does not know, at any
// depth, and names it as a dotted path. Only objects, lists and discriminated
// unions of objects are looked into: what else a schema holds carries no
// fields.
export function unknownField(schema: z.core.$ZodType, value: unknown): string | undefined {
  return walk(schema, value, []);
}

function walk(
  schema: z.core.$ZodType,
  value: unknown,
  path: readonly (string | number)[],
): string | undefined {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodNullable
  ) {
    return walk(schema.unwrap() as z.core.$ZodType, value, path);
  }
  if (schema instanceof z.ZodPipe) {
    if (schema.in instanceof z.ZodTransform) {
      const next = schema.in.safeParse(value);
      return next.success ? walk(schema.out as z.core.$ZodType, next.data, path) : undefined;
    }
    return walk(schema.in as z.core.$ZodType, value, path);
  }
  if (schema instanceof z.ZodDiscriminatedUnion) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return undefined;
    }
    const key = schema.def.discriminator;
    if (!Object.hasOwn(value, key)) {
      return undefined;
    }
    const tag = (value as Record<string, unknown>)[key];
    const match = (schema.options as readonly z.core.$ZodType[]).find((option) => {
      if (!(option instanceof z.ZodObject) || !Object.hasOwn(option.shape, key)) {
        return false;
      }
      return (option.shape[key] as z.ZodType).safeParse(tag).success;
    });
    return match === undefined ? undefined : walk(match, value, path);
  }
  if (schema instanceof z.ZodArray) {
    if (!Array.isArray(value)) {
      return undefined;
    }
    for (const [index, element] of value.entries()) {
      const found = walk(schema.element as z.core.$ZodType, element, [...path, index]);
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
        ? walk(shape[key] as z.core.$ZodType, held, [...path, key])
        : [...path, key].join(".");
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  return undefined;
}
