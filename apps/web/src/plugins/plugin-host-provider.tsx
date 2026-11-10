"use client";

import { use, useMemo } from "react";
import type { ReactNode } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import type {
  HostComponents,
  LinkProps,
  NavLinkProps,
  PluginHost,
  RecordLinkProps,
} from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { NavLink as SidebarNavLink } from "@/components/app/nav-link";
import { ReadFallback } from "@/components/app/read-fallback";
import { SidebarNavigate } from "@/components/app/sidebar-navigate";
import { ActivityUndo } from "@/components/activity/activity-undo";
import { TimeAgo } from "@/components/app/time-ago";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AggregateChart } from "@/components/charts/aggregate-chart";
import { AggregateStat } from "@/components/charts/aggregate-stat";
import { FieldInput } from "@/components/fields/field-input";
import { FieldValue } from "@/components/fields/field-value";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { RecordPeekLink } from "@/components/record/record-peek";
import { showError } from "@/lib/show-error";
import { applyAgentCalls } from "@/orpc/agent-calls";
import { orpc } from "@/orpc/client";

import { appRegistry } from "./registry";

/** A link that closes the mobile sidebar sheet when it navigates from inside it. */
const Link = ({ children, className, href }: LinkProps) => (
  <NextLink href={href} className={className} onNavigate={use(SidebarNavigate)}>
    {children}
  </NextLink>
);

const NavLink = ({ children, href, matchPrefix }: NavLinkProps) => (
  <SidebarNavLink href={href} matchPrefix={matchPrefix} onNavigate={use(SidebarNavigate)}>
    {children}
  </SidebarNavLink>
);

const RecordLink = ({ children, className, object, recordId }: RecordLinkProps) => (
  <RecordPeekLink object={object.slug} recordId={recordId} className={className}>
    {children}
  </RecordPeekLink>
);

const COMPONENTS: HostComponents = {
  ActivityUndo,
  AggregateChart,
  AggregateStat,
  FieldInput,
  FieldValue,
  Link,
  NavLink,
  ReadFallback,
  RecordLink,
  TimeAgo,
};

/** A field type's label, icon and line behaviour, from its binding; null for a type this build lacks. */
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

/**
 * What plugin UI reaches the app through (`useHost()`): built once per workspace, so it never
 * changes while the workspace's pages are open. What changes (the viewer's role, the page
 * context, the side panel) plugin UI reads through the SDK's hooks where it renders.
 */
export const PluginHostProvider = ({ children }: { children: ReactNode }) => {
  const slug = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();
  const host = useMemo<PluginHost>(
    () => ({
      applyAgentCalls: (calls) =>
        applyAgentCalls(queryClient, calls, () => router.replace(APP_ENTRY_PATH)),
      components: COMPONENTS,
      fields: { format: formatFieldValue, type: fieldTypeOf },
      navigate: (href, options) => {
        if (options?.replace === true) {
          router.replace(href);
        } else {
          router.push(href);
        }
      },
      orpc,
      showError,
      slug,
    }),
    [queryClient, router, slug],
  );
  return <PluginHostContext value={host}>{children}</PluginHostContext>;
};
