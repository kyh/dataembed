"use client";

import {
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";
import { MonitorIcon, MoonIcon, SunIcon, SunMoonIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { use } from "react";
import type { ReactNode } from "react";

import { initialOf } from "#/lib/initial.ts";

import { NavStyleContext } from "./nav-style-context.ts";

const THEMES = [
  { icon: MonitorIcon, label: "System", value: "system" },
  { icon: SunIcon, label: "Light", value: "light" },
  { icon: MoonIcon, label: "Dark", value: "dark" },
] as const;

export const WorkspaceInitial = ({ className, name }: { className?: string; name: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      "flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-[650] tracking-[0.02em] text-primary-foreground shadow-[0_0_0_1px_var(--border)] select-none",
      className,
    )}
  >
    {initialOf(name)}
  </span>
);

const MENU_PLACES = {
  list: { align: "start", side: "top" },
  rail: { align: "start", side: "right" },
  tab: { align: "end", side: "bottom" },
} as const;

/** The menu's button at the rail's head: the workspace's initial, or its shape until `name` is read. */
export const WorkspaceMenuTrigger = ({ label, name }: { label: string; name?: string }) => {
  const navStyle = use(NavStyleContext);

  const initial =
    name === undefined ? (
      <Skeleton
        className={cn("size-7 rounded-full", navStyle === "rail" && "size-5 rounded-[5px]")}
      />
    ) : (
      <WorkspaceInitial
        name={name}
        className={
          navStyle === "rail"
            ? "size-5 rounded-[5px] text-[10px] dark:bg-transparent dark:text-foreground dark:shadow-[inset_0_0_0_1px_var(--border)]"
            : undefined
        }
      />
    );

  return (
    <DropdownMenuTrigger
      aria-label={label}
      className="flex size-7 items-center justify-center rounded-md touch:size-10 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-fill-selected"
    >
      {initial}
    </DropdownMenuTrigger>
  );
};

export const WorkspaceMenuContent = ({ children }: { children: ReactNode }) => {
  const { align, side } = MENU_PLACES[use(NavStyleContext)];

  return (
    <DropdownMenuContent side={side} align={align} className="w-60">
      {children}
    </DropdownMenuContent>
  );
};

/** The menu's row that switches the theme. */
export const ThemeItems = () => {
  const { setTheme, theme } = useTheme();

  return (
    <DropdownMenuGroup className="flex h-7.5 items-center gap-2 pr-1 pl-2">
      <SunMoonIcon aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />
      <DropdownMenuLabel className="flex-1 p-0 text-(length:--ui-text) font-normal text-foreground">
        Theme
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={theme}
        onValueChange={setTheme}
        className="flex gap-px rounded-md bg-fill-selected p-0.5"
      >
        {THEMES.map((option) => (
          <DropdownMenuRadioItem
            key={option.value}
            value={option.value}
            aria-label={option.label}
            title={option.label}
            closeOnClick={false}
            className="size-5.5 min-h-0 justify-center rounded-[5px] p-0 focus:bg-fill-hover data-checked:bg-background data-checked:shadow-lift [&_svg:not([class*='size-'])]:size-3.5 data-checked:[&_svg]:text-foreground *:data-[slot=dropdown-menu-radio-item-indicator]:hidden"
          >
            <option.icon />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
};
