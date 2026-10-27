import { appRouter } from "@repo/service";
import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod";

import { siteConfig } from "@/lib/site-config";
import { ERROR_STATUS_MAP } from "@/orpc/http";

export const OPENAPI_PREFIX = "/api/v1";

const generator = new OpenAPIGenerator({
  converters: [new ZodToJsonSchemaConverter()],
});

const DESCRIPTION = [
  `The ${siteConfig.name} API: the CRM's whole surface — objects and their attributes, records, saved views, data sources, plugins and their runs — the same operations the app and its copilot use.`,
  "Every operation is a POST with a JSON body; errors are JSON with `code` and `message`.",
  "Authenticate scripts and agents with a workspace API key (`Authorization: Bearer de_…`, created in Settings → AI & agents). A key acts in its own workspace with the scopes it was given: `records:read` and `records:write` for records, `schema:read` to read objects and `schema:write` to change objects, attributes and views, `plugins:run` to run plugin actions (actions on records also need `records:read`) and read their runs. Changes are recorded under the key's name.",
  "Data sources, plugin settings, AI settings, API keys, copilot threads and the team (members, invitations, the caller's workspaces) handle credentials or belong to a person: they need a signed-in session (the `sessionCookie` scheme) and refuse API keys.",
  "Agents that speak MCP can use the same API key at /api/mcp instead.",
].join("\n\n");

/**
 * Operations only a signed-in person may call — the service routers guard them with
 * `requireWorkspace("session")`; `api/v1/[[...rest]]/api-key.test.ts` checks this list against them.
 */
const SESSION_ONLY_OPERATIONS: readonly string[] = [
  "/agent/",
  "/ai/",
  "/apiKeys/",
  "/dataSources/",
  "/plugins/setEnabled",
  "/plugins/updateSettings",
  "/workspace/invitations",
  "/workspace/list",
  "/workspace/members",
];

export const isSessionOnlyOperation = (path: string) =>
  SESSION_ONLY_OPERATIONS.some((prefix) => path.startsWith(prefix));

/**
 * Operations that need a signed-in person but no workspace (`requireSession`): an API key is
 * answered UNAUTHORIZED there, like any caller without a session. Exact paths.
 */
const SIGNED_IN_OPERATIONS: ReadonlySet<string> = new Set(["/workspace/invitation"]);

/** Whether an operation takes only the session cookie, never an API key. */
export const requiresSessionCookie = (path: string) =>
  isSessionOnlyOperation(path) || SIGNED_IN_OPERATIONS.has(path);

const generate = () =>
  generator.generate(appRouter, {
    base: {
      components: {
        securitySchemes: {
          apiKey: {
            bearerFormat: "de_…",
            description:
              "A workspace API key, sent as `Authorization: Bearer de_…`. Its scopes decide what it may do.",
            scheme: "bearer",
            type: "http",
          },
          sessionCookie: {
            description:
              "The better-auth session cookie, set by signing in at /auth/login. Deployments served over https name it `__Secure-better-auth.session_token`; plain-http local development uses `better-auth.session_token`.",
            in: "cookie",
            name: "__Secure-better-auth.session_token",
            type: "apiKey",
          },
        },
      },
      // Absolute: OpenAPI requires these to be URIs, and viewers on another origin follow them.
      externalDocs: { description: "API guide", url: `${siteConfig.url}/docs/api` },
      info: {
        contact: { email: siteConfig.email, url: `${siteConfig.url}/contact` },
        description: DESCRIPTION,
        title: `${siteConfig.name} API`,
        version: "1.0.0",
      },
      // Either credential, except where an operation requires the session cookie.
      security: [{ apiKey: [] }, { sessionCookie: [] }],
      // Relative to wherever the document is served, so self-hosted and preview deployments
      // point at themselves rather than at the hosted app.
      servers: [{ url: OPENAPI_PREFIX }],
    },
    errorStatusMap: ERROR_STATUS_MAP,
    // The generator builds 3.2 and downgrades; 3.1.2 is what this document has always declared.
    version: "3.1.2",
  });

/** The spec, with session-only operations requiring the cookie instead of either credential. */
export const generateOpenAPISpec = async () => {
  const spec = await generate();
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    if (item?.post && requiresSessionCookie(path)) {
      item.post.security = [{ sessionCookie: [] }];
    }
  }
  return spec;
};
