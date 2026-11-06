"use client";

import { use, useMemo } from "react";
import type { ReactNode } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { CORE_TYPE_META, isCoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { iconNameSchema } from "@repo/contract/icon";
import { recordHref } from "@repo/contract/record/record-schema";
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
import { SidebarNavigate } from "@/components/app/sidebar-navigate";
import { TimeAgo } from "@/components/app/time-ago";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { FieldInput } from "@/components/fields/field-input";
import { FieldValue } from "@/components/fields/field-value";
import { formatAttributeValue, formatAttributeValueForViewer } from "@/lib/format-value";
import { showError } from "@/lib/show-error";
import { applyAgentCalls } from "@/orpc/agent-calls";
import { orpc } from "@/orpc/client";
import { readsRefreshed } from "@/orpc/mutation-effects";

import { useCreateObject } from "./create-object-provider";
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
  <Link href={recordHref(useWorkspaceSlug(), object.slug, recordId)} className={className}>
    {children}
  </Link>
);

const COMPONENTS: HostComponents = { FieldInput, FieldValue, Link, NavLink, RecordLink, TimeAgo };

/** A value as text: the pinned rendering, or the viewer's once hydrated (`viewer`). */
const format = (
  attribute: Attribute,
  value: JsonValue | undefined,
  options?: { viewer?: boolean },
) =>
  options?.viewer === undefined
    ? formatAttributeValue(attribute, value)
    : formatAttributeValueForViewer(attribute, value, options.viewer);

/** A field type's label, icon and line behaviour; null for a type this build lacks. */
const fieldTypeOf = (type: string) => {
  if (isCoreAttributeType(type)) {
    const meta = CORE_TYPE_META[type];
    return {
      icon: iconNameSchema.parse(meta.icon),
      label: meta.label,
      multiline: type === "long_text" || type === "json",
    };
  }
  const plugin = appRegistry.fieldType(type);
  return plugin
    ? {
        icon: plugin.declaration.icon,
        label: plugin.declaration.label,
        multiline: plugin.binding.multiline === true,
      }
    : null;
};

/**
 * What plugin UI reaches the app through (`useHost()`): built once per workspace, so it never
 * changes while the workspace's pages are open (O31). What changes (the viewer's role, the page
 * context, the side panel) plugin UI reads through the SDK's hooks where it renders.
 */
export const PluginHostProvider = ({ children }: { children: ReactNode }) => {
  const slug = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();
  const createObject = useCreateObject();
  const host = useMemo<PluginHost>(
    () => ({
      applyAgentCalls: (calls) =>
        applyAgentCalls(queryClient, calls, () => router.replace(APP_ENTRY_PATH)),
      components: COMPONENTS,
      createObject,
      fields: { format, type: fieldTypeOf },
      navigate: (href, options) => {
        if (options?.replace === true) {
          router.replace(href);
        } else {
          router.push(href);
        }
      },
      orpc,
      readsRefreshed: (keys) => readsRefreshed(queryClient, keys),
      showError,
      slug,
    }),
    [createObject, queryClient, router, slug],
  );
  return <PluginHostContext value={host}>{children}</PluginHostContext>;
};
