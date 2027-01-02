"use client";

import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { isBundled } from "@repo/contract/plugin/plugin-schema";
import { isListedPage } from "@repo/contract/plugin/workspace-plugin-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import {
  objectHref,
  pageHref,
  sqlHref,
  viewHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { viewsHref } from "./data-param.ts";
import { offeredViews } from "./offered-views.ts";

/** A view to pick: `href` where it is, or `make` for one that's made, then opened, when picked. */
export type ViewChoice = {
  description: string;
  icon: string;
  id: string;
  /** Of a view: what it is set to, such as the field its columns are. */
  options?: JsonObject;
  /** Made by someone, not only on offer. */
  saved: boolean;
  /** What its preview draws: see ViewPreview. A view's is its type. */
  sketch: string;
  title: string;
} & ({ href: `/${string}` } | { make: () => void; making: boolean });

/**
 * What the workspace can be seen as, `objectSlug`'s records the data: the views that fit them, the
 * plugin pages about them, and the SQL editor. `showData` opens another object in a view of `type`
 * where it has or can have one, else in its first.
 */
export const useViews = (objectSlug: string | null) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const mayCreate = useMayCall(["views", "create"]);
  const mayQuery = useMayCall(["sql", "query"]);

  const create = useMutation(
    orpc.views.create.mutationOptions({
      onSuccess: ({ view }, { object }) => {
        router.push(viewHref(workspace, object, view.id));
      },
    }),
  );

  const detail = useQuery({
    ...orpc.objects.get.queryOptions({ input: { object: objectSlug ?? "", workspace } }),
    enabled: objectSlug !== null,
  });

  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace } }));
  const installed = plugins.data?.plugins ?? [];

  const onPluginIds = new Set(
    installed
      .filter((plugin) => isBundled(plugin) && plugin.status.state !== "disabled")
      .map(({ id }) => id),
  );

  const choicesOf = ({ fields, object, views }: ObjectDetail) =>
    offeredViews({
      fields,
      mayCreate,
      object,
      onPluginIds,
      viewTypes: appRegistry.viewTypes,
      views,
    }).map<ViewChoice>((offered) => {
      const { declaration, type } = offered.viewType;
      const { description, icon, title } = declaration;

      if (offered.kind === "saved") {
        const { config, id, name } = offered.view;

        return {
          description: name === title ? description : title,
          href: viewHref(workspace, object.slug, id),
          icon,
          id,
          options: config.options[type],
          saved: true,
          sketch: type,
          title: name,
        };
      }

      const input = { name: title, object: object.slug, options: offered.options, type, workspace };

      return {
        description,
        icon,
        id: type,
        make: () => {
          create.mutate(input);
        },
        making: create.isPending && create.variables.type === type,
        options: offered.options,
        saved: false,
        sketch: type,
        title,
      };
    });

  const showData = async (slug: string, type: string | null) => {
    if (pathname === workspacePath(workspace)) {
      router.replace(viewsHref(workspace, slug));

      return;
    }

    const read = await queryClient
      .query(orpc.objects.get.queryOptions({ input: { object: slug, workspace } }))
      .catch(() => null);

    const choices = read === null ? [] : choicesOf(read);
    const choice = choices.find(({ sketch }) => sketch === type) ?? choices[0];

    if (choice && "make" in choice) {
      choice.make();
    } else {
      router.push(choice?.href ?? objectHref(workspace, slug));
    }
  };

  const pages = installed.flatMap((plugin) =>
    plugin.origin === "workspace"
      ? plugin.pages
          .filter(
            (page) =>
              isListedPage(page) &&
              (page.objects.length === 0 || page.objects.some((slug) => slug === objectSlug)),
          )
          .map<ViewChoice>((page) => ({
            description: page.description ?? plugin.name,
            href: pageHref(workspace, plugin.id, page.id),
            icon: page.icon,
            id: `${plugin.id}/${page.id}`,
            saved: true,
            sketch: "page",
            title: page.title,
          }))
      : [],
  );

  const editor: ViewChoice = {
    description: "Write queries, with a sidebar and tabs around every page.",
    href: sqlHref(workspace),
    icon: "square-terminal",
    id: "sql",
    saved: true,
    sketch: "sql",
    title: "SQL editor",
  };

  return {
    choices: detail.data && plugins.data ? [...pages, ...choicesOf(detail.data)] : null,
    creating: create.isPending,
    editor: mayQuery ? editor : null,
    error: detail.error,
    showData,
  };
};
