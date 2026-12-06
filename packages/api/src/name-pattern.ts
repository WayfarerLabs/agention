// Agent, session and topic names: 1 to 63 lowercase ASCII letters, digits,
// hyphens and underscores, starting with a letter or digit. Names appear
// unescaped in URL paths and directory names, so the grammar admits nothing
// that needs escaping in either.
//
// This module imports nothing, so it has its own entry point, which the web
// UI's service worker loads without the schemas and Zod.
const nameChars = "a-z0-9_-";
const nameLength = 63;
export const nameBody = `[a-z0-9][${nameChars}]{0,${nameLength - 1}}`;
export const namePattern = new RegExp(`^${nameBody}$`);

// A search of names, which ignores case: part of a name, 0 or more of its
// characters, alone or after an agent's name and a slash. It takes either
// case in its classes rather than by a flag, since a JSON Schema pattern
// carries none.
const eitherCase = (pattern: string) => pattern.replaceAll("a-z", "A-Za-z");
export const nameSearchPattern = new RegExp(
  `^(?:${eitherCase(nameBody)}/)?[${eitherCase(nameChars)}]{0,${nameLength}}$`,
);
