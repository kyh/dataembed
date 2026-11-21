import type { z } from "zod";
import { cn } from "cn";

import type { mcpServerCheckSchema } from "@repo/contract/mcp-server/mcp-server-schema";
import { listSome, pluralize } from "@repo/contract/text";

/** What connecting to an MCP server found: its tools, or why it failed. */
export type McpServerCheck = z.infer<typeof mcpServerCheckSchema>;

/** A check's outcome in a line: the tools it found, or why it couldn't connect. */
export const McpServerCheckNote = ({
  check,
  className,
}: {
  check: McpServerCheck;
  className?: string;
}) =>
  check.ok ? (
    <p className={cn("text-xs text-muted-foreground", className)}>
      {check.tools.length === 0
        ? "It answered, with no tools."
        : `It answered with ${pluralize(check.tools.length, "tool")}: ${listSome(check.tools, 5)}.`}
    </p>
  ) : (
    <p className={cn("text-xs text-destructive", className)}>{check.message}</p>
  );
