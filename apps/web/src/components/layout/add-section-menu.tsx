"use client";

import type { PlaceId } from "@repo/contract/plugin/places";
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
import { PlusIcon } from "lucide-react";

import { useLayoutEditorContext } from "./layout-editor.tsx";

/**
 * "Add section" ("Add tab" for tabs): the sections that can go in this place and aren't showing,
 * those placed nowhere (offered) and those hidden here.
 */
export const AddSectionMenu = ({ place }: { place: PlaceId }) => {
  const { dispatch, layout } = useLayoutEditorContext();

  const offered = layout.contributions.filter(
    (contribution) =>
      contribution.default.place === place && layout.offered.includes(contribution.id),
  );

  const hidden =
    layout.places
      .find((candidate) => candidate.place === place)
      ?.sections.filter((section) => section.hiddenBy !== null) ?? [];

  const candidates = [...offered, ...hidden].filter(
    (candidate) => candidate.state !== "plugin_off",
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={candidates.length === 0}
          />
        }
      >
        <PlusIcon data-icon="inline-start" />
        {place === "record.tabs" ? "Add tab" : "Add section"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Not showing</DropdownMenuLabel>
          {candidates.map((candidate) => (
            <DropdownMenuItem
              key={candidate.id}
              onClick={() => {
                dispatch({ op: { id: candidate.id, op: "show", place }, type: "op" });
              }}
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
