"use client";

import { use, useMemo } from "react";
import type { ReactNode } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";

import { APP_ENTRY_PATH, recordHref } from "@repo/contract/workspace/workspace-paths";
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
import { useUndo } from "@/components/activity/use-undo";
import { TimeAgo } from "@/components/app/time-ago";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { FieldInput } from "@/components/fields/field-input";
import { useAside } from "@/components/layout/aside-provider";
import { FieldValueView } from "@/components/fields/field-value";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { showError } from "@/lib/show-error";
import { applyAgentCalls } from "@/orpc/agent-calls";
import { orpc } from "@/orpc/client";

import { appRegistry } from "./registry";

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

const RecordLink = ({ children, className, object, recordId }: RecordLinkProps) => {
  const workspace = useWorkspaceSlug();

  return object.primaryKey === null ? (
    <span className={cn(className, "hover:no-underline")}>{children}</span>
  ) : (
    <Link href={recordHref(workspace, object.slug, recordId)} className={className}>
      {children}
    </Link>
  );
};

const COMPONENTS: HostComponents = {
  ActivityUndo,
  FieldInput,
  FieldValue: FieldValueView,
  Link,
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
 * context, the side panel) plugin UI reads through the SDK's hooks where it renders.
 */
export const PluginHostProvider = ({ children }: { children: ReactNode }) => {
  const slug = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();
  const offerUndo = useUndo();
  const askCopilot = useAside()?.ask ?? ignoreAsk;

  const host = useMemo<PluginHost>(
    () => ({
      applyAgentCalls: (calls) =>
        applyAgentCalls(queryClient, calls, () => router.replace(APP_ENTRY_PATH)),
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
