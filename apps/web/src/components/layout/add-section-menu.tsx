"use client";

import Link from "next/link";
import { PlusIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";

import type { SlotId } from "@repo/contract/plugin/slots";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

import { useLayoutEditorContext } from "./layout-editor";

/**
 * "Add section" ("Add tab" for tabs): the sections that can go in this slot and aren't showing,
 * those placed nowhere (offered) and those hidden here. One whose plugin is off can't be added;
 * someone who may turn plugins on gets a link to it (the menu opens after a click, so the role is
 * known by then).
 */
export const AddSectionMenu = ({ slot }: { slot: SlotId }) => {
  const { dispatch, layout } = useLayoutEditorContext();
  const slug = useWorkspaceSlug();
  const mayTurnOn = useMayCallOnceKnown(["plugins", "setEnabled"]);
  const offered = layout.contributions.filter(
    (contribution) =>
      contribution.default.slot === slot && layout.offered.includes(contribution.id),
  );
  const hidden =
    layout.slots
      .find((candidate) => candidate.slot === slot)
      ?.sections.filter((section) => section.hiddenBy !== null) ?? [];
  const candidates = [
    ...offered.map((contribution) => ({ ...contribution, pluginId: contribution.plugin.id })),
    ...hidden,
  ];
  const off = candidates.filter((candidate) => candidate.state === "plugin_off");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={candidates.length === 0}
          />
        }
      >
        <PlusIcon />
        {slot === "record.tabs" ? "Add tab" : "Add section"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Not showing</DropdownMenuLabel>
          {candidates.map((candidate) => (
            <DropdownMenuItem
              key={candidate.id}
              disabled={candidate.state === "plugin_off"}
              onClick={() => dispatch({ op: { id: candidate.id, op: "show", slot }, type: "op" })}
            >
              <Icon name={candidate.icon} />
              {candidate.title}
              {candidate.state === "plugin_off" ? (
                <span className="ml-auto text-xs text-muted-foreground">Plugin off</span>
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {mayTurnOn && off.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            {off.map((candidate) => (
              <DropdownMenuLinkItem
                key={candidate.id}
                render={<Link href={settingsHref(slug, `plugins/${candidate.pluginId}`)} />}
              >
                Turn on the plugin of {candidate.title}
              </DropdownMenuLinkItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
