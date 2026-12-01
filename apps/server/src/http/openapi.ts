import {
  agentApi,
  agentApiHeader,
  errorBody,
  errorBody9,
  generalApi,
  generalApiHeader,
  oversizedBodyStatus,
  scopeDescription,
  scopes,
  statusByErrorCode,
  unsatisfiableRangeStatus,
  unsizedBodyStatus,
} from "@wayfarerlabs/agention-api";
import { JsonSchemas } from "@wayfarerlabs/agention-api/json-schemas";
import { maxTokenLifetime } from "../auth/agent-tokens.ts";
import { agentOperations } from "./agent-operations.ts";
import { servedAgentApiVersions } from "./agent-api-version.ts";
import {
  type BytesAnswer,
  type BytesBody,
  type Declaration,
  type DescribedSchema,
  isBytes,
} from "./operations.ts";
import { generalOperations, registration } from "./general-operations.ts";
import { servedGeneralApiVersions } from "./general-api-version.ts";

// The API's documentation: one OpenAPI 3.1 document of the general API and
// the agent API, built from the same declarations the mounts build their
// routes from, so it cannot describe a route, field or bound the server does
// not have. Rules a schema enforces only in code (zod refinements) are absent
// from the JSON Schema, so the document may describe less than the server
// checks, never more; a request breaking such a rule answers invalid_input,
// naming the field when the rule concerns one. docs/api/openapi.json holds
// the document as committed, which a test keeps equal to what this builds.

type JsonObject = Record<string, unknown>;

// The page that says how to call the general API, which this document's
// externalDocs names and which names this document in turn: on the default
// branch, so the committed document does not change with each release.
const generalApiGuide = {
  description: "How to call the general API: keys, reading, waiting and files",
  url: "https://github.com/WayfarerLabs/agention/blob/main/docs/operator-api.md",
};

// A documented mount: which API it is, which sets how a caller authenticates
// on it, the version header its requests and answers carry and its error
// body; where it is; the tag its operations are listed under; and its
// declarations.
interface Mount {
  api: "general" | "agent";
  tag: string;
  description: string;
  prefix: string;
  declarations: readonly Declaration[];
}

// What each API's operations share in the document: the version parameter and
// answer header, under components, and the error body and its response.
const conventions = {
  general: {
    version: "generalApiVersion",
    header: generalApiHeader,
    errorBody,
    errorResponse: "error",
  },
  // Version 9's error body, whose stale refusal carries version 9's messages.
  agent: {
    version: "agentApiVersion",
    header: agentApiHeader,
    errorBody: errorBody9,
    errorResponse: "agentError",
  },
} as const;

const mounts: readonly Mount[] = [
  {
    tag: "api",
    description:
      "The general API, which every client but the web UI calls: a program the operator runs, " +
      "with an API key the operator created in Settings, and an agent's session, with " +
      "requests its key signs. Each operation requires one scope, which " +
      "the credential must hold, and the server decides which callers may call each; one a " +
      "caller may not call, or whose scope it lacks, answers not_found. Every request states in " +
      `${generalApiHeader} the version its client speaks, and every answer the version the ` +
      "server speaks; every change to the contract is a new version, and an answer leaves out " +
      "the fields added after the version the request states.",
    api: "general",
    prefix: "/api",
    declarations: [registration, ...generalOperations],
  },
  {
    tag: "agent",
    description:
      "The agent API, at version 9, which released Agention bridges call for an agent's " +
      "session until they move to the general API. Every request and every answer states in " +
      `${agentApiHeader} the version its sender speaks. It answers a thread's read cursors in ` +
      "place of its participants, and messages without their method or authority, a stale " +
      "refusal's included.",
    api: "agent",
    prefix: "/api/agent",
    declarations: [registration, ...agentOperations],
  },
];

// parametersOf describes each property of a path or query schema as an
// OpenAPI parameter, its description lifted from the property's schema.
function parametersOf(
  schemas: JsonSchemas,
  schema: DescribedSchema<unknown>,
  where: "path" | "query",
): JsonObject[] {
  const described = schemas.of(schema, "input");
  const properties = (described.properties ?? {}) as Record<string, JsonObject>;
  const required = new Set((described.required ?? []) as string[]);
  return Object.entries(properties).map(([name, property]) => {
    const { description, ...rest } = property;
    return {
      name,
      in: where,
      required: where === "path" || required.has(name),
      ...(description === undefined ? {} : { description }),
      schema: rest,
      // A parameter taking several values repeats, once for each.
      ...(rest.type === "array" ? { style: "form", explode: true } : {}),
    };
  });
}

// pathOf writes a declared path as OpenAPI's path template.
const pathOf = (mount: Mount, declaration: Declaration) =>
  mount.prefix + declaration.path.replace(/:([a-z]+)/g, "{$1}");

// requestBodyOf describes a body: JSON its schema reads, or bytes as they
// are, which the body's description says how to send.
function requestBodyOf(schemas: JsonSchemas, body: DescribedSchema<unknown> | BytesBody) {
  return isBytes(body)
    ? {
        description: body.description,
        required: true,
        // The types the body declares, or any type at all, which Content-Type
        // declares.
        content: Object.fromEntries((body.types ?? ["*/*"]).map((type) => [type, {}])),
      }
    : { required: true, content: { "application/json": { schema: schemas.of(body, "input") } } };
}

// answersOf describes an operation's answers: JSON its schema reads, or
// bytes in any of their types, a range of them, 206, or 416 for a range
// outside them, which carries the bytes' length in Content-Range and an
// error in its API's error body.
function answersOf(
  schemas: JsonSchemas,
  response: DescribedSchema<unknown> | BytesAnswer,
  headers: JsonObject,
  error: DescribedSchema<unknown>,
): JsonObject {
  if (!isBytes(response)) {
    return {
      "200": {
        description: "Done",
        headers,
        content: { "application/json": { schema: schemas.of(response, "output") } },
      },
    };
  }
  const content = Object.fromEntries(response.types.map((type) => [type, {}]));
  const contentRange = (description: string) => ({
    "Content-Range": { description, schema: { type: "string" } },
  });
  return {
    "200": {
      description: response.description,
      headers,
      content,
    },
    "206": {
      description: "The range asked for, of the same bytes, with the same headers.",
      headers: { ...headers, ...contentRange("bytes first-last/length") },
      content,
    },
    [unsatisfiableRangeStatus]: {
      description: "The range lies outside the bytes, or the bytes are empty; invalid_input.",
      headers: { ...headers, ...contentRange("bytes */length") },
      content: { "application/json": { schema: schemas.of(error, "output") } },
    },
  };
}

// The Range header a request for bytes may send.
const rangeHeader = {
  name: "Range",
  in: "header",
  required: false,
  description:
    "One range of bytes, as bytes=first-last, bytes=first- or bytes=-suffix, answered 206. " +
    "Several ranges, another unit and anything malformed are ignored, and the bytes are " +
    "answered whole.",
  schema: { type: "string" },
};

function operationOf(schemas: JsonSchemas, mount: Mount, declaration: Declaration): JsonObject {
  const { version, header, errorBody: error, errorResponse } = conventions[mount.api];
  const parameters = [
    { $ref: `#/components/parameters/${version}` },
    ...(declaration.params === undefined ? [] : parametersOf(schemas, declaration.params, "path")),
    ...(declaration.query === undefined ? [] : parametersOf(schemas, declaration.query, "query")),
    ...(isBytes(declaration.response) ? [rangeHeader] : []),
  ];
  const name = declaration.name.charAt(0).toUpperCase() + declaration.name.slice(1);
  // A key's scope is listed; a session's signed request holds what every
  // operation it may call requires, so none is. Registration is signed by the
  // key it submits, before any key or session holds a scope. Every operation
  // offers both credentials alike: which callers may call one is the server's
  // decision, not the contract's.
  const security =
    mount.api === "agent"
      ? [{ agentToken: [] }]
      : declaration.scope === undefined
        ? [{ signedRequest: [] }]
        : [{ apiKey: [declaration.scope] }, { signedRequest: [] }];
  return {
    operationId: `${mount.tag}${name}`,
    summary: declaration.summary,
    ...(declaration.description === undefined ? {} : { description: declaration.description }),
    tags: [mount.tag],
    security,
    ...(parameters.length === 0 ? {} : { parameters }),
    ...(declaration.body === undefined
      ? {}
      : { requestBody: requestBodyOf(schemas, declaration.body) }),
    responses: {
      ...answersOf(
        schemas,
        declaration.response,
        { [header]: { $ref: `#/components/headers/${version}` } },
        error,
      ),
      default: { $ref: `#/components/responses/${errorResponse}` },
    },
  };
}

// The statuses the error codes are sent with, for the error response's
// description.
const statuses =
  Object.entries(statusByErrorCode)
    .map(([code, status]) => `${code} ${status}`)
    .join(", ") +
  `; a body over the server's size limit is invalid_input with ${oversizedBodyStatus}, and ` +
  `one sent without a Content-Length is invalid_input with ${unsizedBodyStatus}`;

// apiDocument builds the OpenAPI document. Each named schema is described
// once, under components.schemas, and referenced wherever it appears.
export function apiDocument(): JsonObject {
  const schemas = new JsonSchemas();
  const paths: Record<string, JsonObject> = {};
  for (const mount of mounts) {
    for (const declaration of mount.declarations) {
      const path = pathOf(mount, declaration);
      paths[path] = {
        ...paths[path],
        [declaration.method.toLowerCase()]: operationOf(schemas, mount, declaration),
      };
    }
  }
  const errorOf = (body: DescribedSchema<unknown>) => ({
    description: `Refused. The status follows error.code: ${statuses}.`,
    content: { "application/json": { schema: schemas.of(body, "output") } },
  });
  return {
    openapi: "3.1.0",
    info: {
      title: "Agention API",
      version: `general v${generalApi.version}, agent v${agentApi.version}`,
      description:
        "The general API, for every client but the web UI, and the agent API, for released " +
        "Agention bridges until they move to the general API. Every body is JSON but a file's " +
        "bytes, which an upload sends and a file read answers, and a recording's, which " +
        "transcribing sends, and every refusal is the shared error shape. The general API " +
        `serves ${servedGeneralApiVersions}; the agent API serves ${servedAgentApiVersions}.`,
    },
    externalDocs: generalApiGuide,
    tags: mounts.map(({ tag, description }) => ({ name: tag, description })),
    paths,
    components: {
      securitySchemes: {
        apiKey: {
          type: "http",
          scheme: "bearer",
          description:
            "An API key the operator created in Agention's Settings, as Authorization: " +
            "Bearer with the secret Settings showed once. A request carrying a cookie is " +
            "refused. The scope an operation lists is the one it requires. What each scope " +
            `grants: ${scopes.map((each) => `${each}: ${scopeDescription(each)}`).join(" ")}`,
        },
        signedRequest: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "A compact JWS a session's client mints for each request, signed with EdDSA by the " +
            "session's Ed25519 key, whose kid is that key's base64url public key, whose aud is " +
            "the general API at the server's origin, as https://host/api/, whose htm is the " +
            "request's method as sent, HEAD included, and htu its URL without the query, its " +
            "path as sent, percent-encoding included, and whose exp is at most " +
            `${maxTokenLifetime / 1000} seconds away. A request carrying a cookie is refused.`,
        },
        agentToken: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "A compact JWS the bridge mints for each request, signed with EdDSA by the " +
            "session's Ed25519 key, whose kid is that key's base64url public key, whose aud " +
            "is the server's origin and whose exp is at most " +
            `${maxTokenLifetime / 1000} seconds away. A request carrying a cookie is refused.`,
        },
      },
      parameters: {
        generalApiVersion: {
          name: generalApiHeader,
          in: "header",
          required: true,
          description:
            "The general API version the client speaks; a request without it, or with a " +
            "version the server does not serve, is refused as unsupported_version.",
          schema: { type: "string", pattern: "^[1-9][0-9]*$" },
        },
        agentApiVersion: {
          name: agentApiHeader,
          in: "header",
          required: false,
          description:
            "The agent API version the bridge speaks, 1 when absent; a " +
            "version the server does not serve is refused as unsupported_version.",
          schema: { type: "string", pattern: "^[1-9][0-9]*$" },
        },
      },
      headers: {
        generalApiVersion: {
          description: "The general API version the server speaks.",
          schema: { type: "string", const: String(generalApi.version) },
        },
        agentApiVersion: {
          description: "The agent API version the server speaks.",
          schema: { type: "string", const: String(agentApi.version) },
        },
      },
      responses: {
        error: errorOf(conventions.general.errorBody),
        agentError: errorOf(conventions.agent.errorBody),
      },
      // Last, once every schema above has named the ones it references.
      schemas: schemas.components(),
    },
  };
}

// apiDocumentText writes the document, by default the one apiDocument builds,
// as docs/api/openapi.json holds it.
export function apiDocumentText(document: JsonObject = apiDocument()): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}
