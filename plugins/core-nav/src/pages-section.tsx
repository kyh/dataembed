"use client";

import { isListedPage } from "@repo/contract/plugin/workspace-plugin-schema";
import { pageHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useMayCall } from "@repo/plugin-sdk/app";
import { Icon } from "@repo/ui/components/icon";
import { useQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";

const NEW_PAGE_PROMPT = "Build me a page that shows ";

/**
 * The Pages sidebar: every page the workspace's plugins add, but those that open on one record
 * (a required param), which their links reach; then New page, which asks the copilot for one, for whoever may ask it.
 */
export const PagesSection = () => {
  const { askCopilot, orpc, slug } = useHost();
  const mayAsk = useMayCall(["threads", "start"]);
  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace: slug } })).data;

  const pages = (plugins?.plugins ?? []).flatMap((plugin) =>
    plugin.origin === "workspace"
      ? plugin.pages.filter(isListedPage).map((page) => ({ page, pluginId: plugin.id }))
      : [],
  );

  return (
    <div className="flex flex-col">
      {pages.map(({ page, pluginId }) => (
        <NavLink key={`${pluginId}/${page.id}`} href={pageHref(slug, pluginId, page.id)}>
          <Icon name={page.icon} />
          <span className="truncate">{page.title}</span>
        </NavLink>
      ))}
      {mayAsk ? (
        <button
          type="button"
          className="flex h-7 items-center gap-1.5 rounded-md pr-1.5 pl-1.75 text-start text-(length:--ui-text) text-muted-foreground outline-none touch:h-10 hover:bg-fill-hover hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5 [&_svg]:shrink-0"
          onClick={() => {
            askCopilot(NEW_PAGE_PROMPT);
          }}
        >
          <PlusIcon />
          New page
        </button>
      ) : null}
    </div>
  );
};
