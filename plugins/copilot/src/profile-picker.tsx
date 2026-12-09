"use client";

import type { PickableProfile } from "@repo/contract/plugin/plugin-schema";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { ChevronDownIcon, UserRoundCogIcon } from "lucide-react";

const NONE = "none";

/** Which profile a new thread starts with: the template's until the person picks another, or none. */
export const ProfilePicker = ({
  onPick,
  picked,
  profiles,
}: {
  onPick: (profile: string | null) => void;
  picked: string | null;
  profiles: readonly PickableProfile[];
}) => {
  const current = profiles.find(({ id }) => id === picked) ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Profile: ${current?.title ?? "none"}`}
        title="What the copilot is told about how to work in this thread"
        className="inline-flex h-6 max-w-40 min-w-0 shrink-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <UserRoundCogIcon className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{current?.title ?? "No profile"}</span>
        <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Profile for this thread</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={current?.id ?? NONE}
            onValueChange={(value: string) => {
              onPick(value === NONE ? null : value);
            }}
          >
            <DropdownMenuRadioItem value={NONE}>No profile</DropdownMenuRadioItem>
            {profiles.map((profile) => (
              <DropdownMenuRadioItem key={profile.id} value={profile.id}>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{profile.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {profile.description ?? profile.plugin}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
