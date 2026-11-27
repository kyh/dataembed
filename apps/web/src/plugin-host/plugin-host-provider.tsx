"use client";

import { APP_ENTRY_PATH, recordHref } from "@repo/contract/workspace/workspace-paths";
import type {
  HostComponents,
  LinkProps,
  NavLinkProps,
  PluginHost,
  RecordLinkProps,
} from "@repo/plugin-sdk/app";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { use, useMemo } from "react";
import type { ReactNode } from "react";

import { ActivityUndo } from "@/components/activity/activity-undo";
import { useUndo } from "@/components/activity/use-undo";
import {
  railLinkClassName,
  NavLink as SidebarNavLink,
  tabLinkClassName,
} from "@/components/app/nav-link";
import { NavStyleContext } from "@/components/app/nav-style-context";
import { ReadFallback } from "@/components/app/read-fallback";
import { SidebarNavigateContext } from "@/components/app/sidebar-navigate-context";
import { TimeAgo } from "@/components/app/time-ago";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useBeside } from "@/components/beside/beside-provider";
import { FieldInput } from "@/components/fields/field-input";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { HostFieldValue } from "@/components/fields/host-field-value";
import { showError } from "@/lib/show-error";
import { applyAgentCalls } from "@/orpc/agent-calls";
import { orpc } from "@/orpc/client";

import { appRegistry } from "./registry";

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

const COMPONENTS: HostComponents = {
  ActivityUndo,
  FieldInput,
  FieldValue: HostFieldValue,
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
  const askCopilot = useBeside()?.ask ?? ignoreAsk;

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
