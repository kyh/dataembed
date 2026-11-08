import { accessAt } from "@repo/contract";
import { isIrreversible, SCOPE_INFOS } from "@repo/contract/access";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import { appRouter } from "@repo/service";
import { ERROR_STATUS_MAP } from "@repo/service/error-status";
import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod";

import { siteConfig } from "@/lib/site-config";

export const OPENAPI_PREFIX = "/api/v1";

const generator = new OpenAPIGenerator({
  converters: [new ZodToJsonSchemaConverter()],
});

const DESCRIPTION = [
  `The ${siteConfig.name} API: the CRM's whole surface — objects and their attributes, records, saved views, data sources, plugins, settings, API keys and the team — the same operations the app and its copilot use.`,
  "Every operation is a POST with a JSON body; errors are JSON with `code` and `message`.",
  "An operation in a workspace names it in its body: `workspace`, the workspace's slug (`acme-k3x9q0`, the first segment of its pages' URLs). A key names its own workspace; it is refused in any other.",
  `Authenticate scripts and agents with a workspace API key (\`Authorization: Bearer de_…\`, created in ${AI_SETTINGS_LOCATION}). A key acts in its own workspace for the person who made it, with the scope it was given (listed under the \`apiKey\` scheme), capped by their role now; changes are recorded under the key's name.`,
  "Each operation's `x-dataembed-access` says who may call it: `callers` (`agents`: API keys too; `people`: only someone signed in; `anyone`: no credential needed), the `scope` a key needs, `ownerOnly` when only an owner's key may call it, and `irreversible` when nothing undoes it.",
  "The few `people` operations — a person's workspaces, an invitation sent to them, the operators' waitlist — need the session cookie (the `sessionCookie` scheme), refuse API keys and name no workspace.",
  "Agents that speak MCP can use the same API key at /api/mcp instead, or connect there by signing in (OAuth); the access tokens of apps connected that way work only at /api/mcp.",
].join("\n\n");

const API_KEY_DESCRIPTION = [
  "A workspace API key, sent as `Authorization: Bearer de_…`. Its scope decides what it may do, each including the one before:",
  SCOPE_INFOS.map((scope) => `- \`${scope.id}\` (${scope.label}): ${scope.description}`).join("\n"),
  "A key's scope is never above what its creator's role holds now: members reach `write`, owners and admins `admin`.",
].join("\n\n");

/** What the operation at `path` (`/records/list`) declares, for its `x-dataembed-access`. */
const accessOf = (path: string) => {
  const declared = accessAt(path.split("/").filter((segment) => segment !== ""));
  if (!declared) {
    throw new Error(`${path} declares no access.`);
  }
  return declared;
};

const generate = () =>
  generator.generate(appRouter, {
    base: {
      components: {
        securitySchemes: {
          apiKey: {
            bearerFormat: "de_…",
            description: API_KEY_DESCRIPTION,
            scheme: "bearer",
            type: "http",
          },
          sessionCookie: {
            description: `The better-auth session cookie, set by signing in at /auth/login. Deployments served over https name it \`__Secure-better-auth.session_token\`; plain-http local development uses \`better-auth.session_token\`. A person may belong to several workspaces: each call names the one it is for (the body's \`workspace\`).`,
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

/**
 * The spec, each operation carrying its declared access (`x-dataembed-access`), the operations
 * only people may call requiring the cookie instead of either credential, and the public ones
 * requiring none.
 */
export const generateOpenAPISpec = async () => {
  const spec = await generate();
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    const operation = item?.post;
    if (operation) {
      const declared = accessOf(path);
      const irreversible = isIrreversible(declared);
      if (declared.callers === "people") {
        operation["x-dataembed-access"] = { callers: "people", irreversible };
        operation.security = [{ sessionCookie: [] }];
      } else if (declared.callers === "anyone") {
        operation["x-dataembed-access"] = { callers: "anyone", irreversible };
        // An empty list, unlike none, overrides the document's default: no credential at all.
        operation.security = [];
      } else {
        const { ownerOnly = false, scope } = declared;
        operation["x-dataembed-access"] = { callers: "agents", irreversible, ownerOnly, scope };
      }
    }
  }
  return spec;
};
