import { appRouter } from "@repo/service";
import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod";

import { siteConfig } from "@/lib/site-config";

export const OPENAPI_PREFIX = "/api/v1";

const generator = new OpenAPIGenerator({
  converters: [new ZodToJsonSchemaConverter()],
});

export const generateOpenAPISpec = () =>
  generator.generate(appRouter, {
    base: {
      components: {
        securitySchemes: {
          sessionCookie: {
            description: "better-auth session cookie, set by signing in at /auth/login.",
            in: "cookie",
            name: "__Secure-better-auth.session_token",
            type: "apiKey",
          },
        },
      },
      externalDocs: { description: "API guide", url: `${siteConfig.url}/docs/api` },
      info: {
        contact: { email: siteConfig.email, url: `${siteConfig.url}/contact` },
        description: [
          `${siteConfig.name} turns a plain-English query into a verified, structured dataset (a "webset").`,
          "Create a webset, start a run, then poll getSession until runAlive is false.",
          "Every operation is a POST with a JSON body; errors are JSON with `code` and `message`.",
          "Anonymous websets need no credentials: the webset id is the capability to read and edit it, and anonymous creation is rate limited per IP.",
          "Operations marked with sessionCookie need a better-auth session cookie; there are no API keys.",
        ].join("\n\n"),
        title: `${siteConfig.name} API`,
        version: "1.0.0",
      },
      servers: [{ url: `${siteConfig.url}${OPENAPI_PREFIX}` }],
    },
    // The generator builds 3.2 and downgrades; 3.1.2 is what this document has always declared.
    version: "3.1.2",
  });
