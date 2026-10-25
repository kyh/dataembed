import Link from "next/link";
import { ArrowUpRightIcon } from "lucide-react";

import { CodeSnippet } from "./code-snippet";
import {
  apiBaseUrl,
  claudeCodeCommand,
  curlExample,
  mcpEndpoint,
  mcpServersJson,
  TOKEN_PLACEHOLDER,
} from "./connect-snippets";

const Step = ({ children, title }: { children: React.ReactNode; title: string }) => (
  <div className="flex min-w-0 flex-col gap-2">
    <h4 className="text-sm font-medium">{title}</h4>
    {children}
  </div>
);

/**
 * How to point an external agent at the workspace: the MCP endpoint in the shapes common
 * clients take, and the OpenAPI surface for scripts. Replace the placeholder with a key.
 */
export const ConnectAgent = ({ origin }: { origin: string }) => (
  <div className="flex flex-col gap-5">
    <div>
      <h3 className="font-medium">Connect an agent</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        The MCP server exposes the same tools as the built-in copilot, limited to the key&apos;s
        scopes. Replace <code className="font-mono text-xs">{TOKEN_PLACEHOLDER}</code> with a key
        from above.
      </p>
    </div>
    <Step title="MCP endpoint (Streamable HTTP)">
      <CodeSnippet code={mcpEndpoint(origin)} label="Copy the MCP endpoint" />
    </Step>
    <Step title="Claude Code">
      <CodeSnippet
        code={claudeCodeCommand(origin, TOKEN_PLACEHOLDER)}
        label="Copy the Claude Code command"
      />
    </Step>
    <Step title="Cursor and other MCP clients">
      <p className="text-xs text-muted-foreground">
        Add this to <code className="font-mono">.cursor/mcp.json</code>, or the{" "}
        <code className="font-mono">mcpServers</code> config of your client.
      </p>
      <CodeSnippet code={mcpServersJson(origin, TOKEN_PLACEHOLDER)} label="Copy the MCP config" />
    </Step>
    <Step title="REST API (OpenAPI)">
      <p className="text-xs text-muted-foreground">
        Every operation is a JSON POST under <code className="font-mono">{apiBaseUrl(origin)}</code>
        , with the same keys.
      </p>
      <CodeSnippet code={curlExample(origin, TOKEN_PLACEHOLDER)} label="Copy the curl example" />
      <div className="flex flex-wrap gap-4 text-sm">
        <a
          href="/openapi.json"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 font-medium underline-offset-2 hover:underline"
        >
          OpenAPI spec
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </a>
        <Link
          href="/docs/agents"
          className="flex items-center gap-1 font-medium underline-offset-2 hover:underline"
        >
          Agents guide
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
        <Link
          href="/docs/api"
          className="flex items-center gap-1 font-medium underline-offset-2 hover:underline"
        >
          API guide
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </Step>
  </div>
);
