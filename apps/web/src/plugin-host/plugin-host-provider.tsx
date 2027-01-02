"use client";

import { APP_ENTRY_PATH, recordHref } from "@repo/contract/workspace/workspace-paths";
import type {
  HostComponents,
  LinkProps,
  NavLinkProps,
  PluginHost,
  RecordLinkProps,
  ViewRecordsProps,
} from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { use, useMemo } from "react";
import type { ReactNode } from "react";

import { ActivityUndo } from "#/components/activity/activity-undo.tsx";
import { useUndo } from "#/components/activity/use-undo.ts";
import { LoadMore } from "#/components/app/load-more.tsx";
import {
  railLinkClassName,
  NavLink as SidebarNavLink,
  tabLinkClassName,
} from "#/components/app/nav-link.tsx";
import { NavStyleContext } from "#/components/app/nav-style-context.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { SidebarNavigateContext } from "#/components/app/sidebar-navigate-context.ts";
import { TimeAgo } from "#/components/app/time-ago.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AggregateChart } from "#/components/charts/aggregate-chart.tsx";
import { useChatBar } from "#/components/chat-bar/chat-bar-provider.tsx";
import { FieldInput } from "#/components/fields/field-input.tsx";
import { formatFieldValue } from "#/components/fields/format-field-value.ts";
import { HostFieldValue } from "#/components/fields/host-field-value.tsx";
import { useViewRows } from "#/components/records/use-record-list.ts";
import { showError } from "#/lib/show-error.ts";
import { applyAgentCalls } from "#/orpc/agent-calls.ts";
import { orpc } from "#/orpc/client.ts";

import { appRegistry } from "./registry.ts";

const NAV_LINK_CLASS_NAMES = {
  list: undefined,
  rail: railLinkClassName,
  tab: tabLinkClassName,
} as const;

const Link = ({ children, className, href }: LinkProps) => (
  <NextLink href={href} className={className} onNavigate={use(SidebarNavigateContext)}>
    {children}
  </NextLink>
);

const NavLink = ({ children, href, matchPrefix }: NavLinkProps) => (
  <SidebarNavLink
    href={href}
    matchPrefix={matchPrefix}
    onNavigate={use(SidebarNavigateContext)}
    className={NAV_LINK_CLASS_NAMES[use(NavStyleContext)]}
  >
    {children}
  </SidebarNavLink>
);

const RecordLink = ({ children, className, object, recordId }: RecordLinkProps) => {
  const workspace = useWorkspaceSlug();

  return object.keyColumns === null ? (
    <span className={cn(className, "hover:no-underline")}>{children}</span>
  ) : (
    <Link href={recordHref(workspace, object.slug, recordId)} className={className}>
      {children}
    </Link>
  );
};

const ViewRecords = ({ children, dateRange, object, query }: ViewRecordsProps) => {
  const { rows, status, total, referenceLabels } = useViewRows(
    { ...query, object: object.id },
    dateRange,
  );

  if (status.kind === "loading" || status.kind === "failed") {
    return <ReadFallback read={status.kind === "failed" ? status.read : { kind: "loading" }} />;
  }

  return (
    <>
      {children({
        more: status.kind === "ready" ? status.more : { kind: "none" },
        referenceLabels,
        rows,
        total,
      })}
    </>
  );
};

const COMPONENTS: HostComponents = {
  AggregateChart,
  ViewRecords,
  ActivityUndo,
  FieldInput,
  FieldValue: HostFieldValue,
  Link,
  LoadMore,
  NavLink,
  ReadFallback,
  RecordLink,
  TimeAgo,
};

const fieldTypeOf = (type: string) => {
  const fieldType = appRegistry.fieldType(type);

  return fieldType
    ? {
        icon: fieldType.declaration.icon,
        label: fieldType.declaration.label,
        multiline: fieldType.binding.multiline === true,
      }
    : null;
};

const ignoreAsk = () => null;

/**
 * What plugin UI reaches the app through (`useHost()`): built once per workspace, so it never
 * changes while the workspace's pages are open. What changes (the viewer's role, the page
 * context, the chat bar) plugin UI reads through the SDK's hooks where it renders.
 */
export const PluginHostProvider = ({ children }: { children: ReactNode }) => {
  const slug = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();
  const offerUndo = useUndo();
  const askCopilot = useChatBar()?.ask ?? ignoreAsk;

  const host = useMemo<PluginHost>(
    () => ({
      applyAgentCalls: async (calls) => {
        await applyAgentCalls(queryClient, calls, () => {
          router.replace(APP_ENTRY_PATH);
        });
      },
      askCopilot,
      components: COMPONENTS,
      fields: { format: formatFieldValue, type: fieldTypeOf },
      navigate: (href, options) => {
        if (options?.replace === true) {
          router.replace(href);
        } else {
          router.push(href);
        }
      },
      offerUndo,
      orpc,
      showError,
      slug,
    }),
    [askCopilot, offerUndo, queryClient, router, slug],
  );

  return <PluginHostContext value={host}>{children}</PluginHostContext>;
};
