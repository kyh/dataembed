"use client";

import { PlusIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";

import type { SlotId } from "@repo/contract/plugin/slots";

import { useLayoutEditorContext } from "./layout-editor";

/**
 * "Add section" ("Add tab" for tabs): the sections that can go in this slot and aren't showing,
 * those placed nowhere (offered) and those hidden here.
 */
export const AddSectionMenu = ({ slot }: { slot: SlotId }) => {
  const { dispatch, layout } = useLayoutEditorContext();

  const offered = layout.contributions.filter(
    (contribution) =>
      contribution.default.slot === slot && layout.offered.includes(contribution.id),
  );

  const hidden =
    layout.slots
      .find((candidate) => candidate.slot === slot)
      ?.sections.filter((section) => section.hiddenBy !== null) ?? [];

  const candidates = [...offered, ...hidden].filter(
    (candidate) => candidate.state !== "plugin_off",
  );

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
              onClick={() => dispatch({ op: { id: candidate.id, op: "show", slot }, type: "op" })}
            >
              <Icon name={candidate.icon} />
              {candidate.title}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
