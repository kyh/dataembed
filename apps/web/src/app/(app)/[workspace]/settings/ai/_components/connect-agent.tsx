import Link from "next/link";
import { ArrowUpRightIcon } from "lucide-react";

import { CodeSnippet } from "@/components/app/code-snippet";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import {
  apiBaseUrl,
  claudeCodeCommand,
  claudeCodeSignInCommand,
  curlExample,
  mcpEndpoint,
  mcpServersJson,
  TOKEN_PLACEHOLDER,
} from "@/lib/agent/connect-snippets";

const Step = ({ children, title }: { children: React.ReactNode; title: string }) => (
  <div className="flex min-w-0 flex-col gap-2">
    <h4 className="text-sm font-medium">{title}</h4>
    {children}
  </div>
);

/**
 * How to point an external agent at the workspace: the MCP URL, which clients connect to by
 * signing in; the same with an API key for clients that only send a header; and the OpenAPI
 * surface for scripts.
 */
export const ConnectAgent = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="font-medium">Connect an agent</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          The MCP server exposes the same tools as the built-in copilot, limited to what you allow.
        </p>
      </div>
      <Step title="Claude, ChatGPT, Claude Code, Cursor: add this URL and sign in">
        <p className="text-xs text-muted-foreground">
          Add it as a custom connector or MCP server. Signing in, you pick the workspace and what
          the app may do; it shows up under Connected apps.
        </p>
        <CodeSnippet code={mcpEndpoint(origin)} label="Copy the MCP URL" />
      </Step>
      <Step title="Claude Code">
        <CodeSnippet code={claudeCodeSignInCommand(origin)} label="Copy the Claude Code command" />
      </Step>
      <Step title="With an API key">
        <p className="text-xs text-muted-foreground">
          For clients that only send a header, and for scripts. Replace{" "}
          <code className="font-mono">{TOKEN_PLACEHOLDER}</code> with a key from above.
        </p>
        <CodeSnippet
          code={claudeCodeCommand(origin, TOKEN_PLACEHOLDER)}
          label="Copy the Claude Code command with a key"
        />
        <p className="text-xs text-muted-foreground">
          Or add this to <code className="font-mono">.cursor/mcp.json</code>, or the{" "}
          <code className="font-mono">mcpServers</code> config of your client.
        </p>
        <CodeSnippet code={mcpServersJson(origin, TOKEN_PLACEHOLDER)} label="Copy the MCP config" />
      </Step>
      <Step title="REST API (OpenAPI)">
        <p className="text-xs text-muted-foreground">
          Every operation is a JSON POST under{" "}
          <code className="font-mono">{apiBaseUrl(origin)}</code>, with an API key and a body that
          names the workspace (<code className="font-mono">{workspace}</code>).
        </p>
        <CodeSnippet
          code={curlExample(origin, TOKEN_PLACEHOLDER, workspace)}
          label="Copy the curl example"
        />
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
};
