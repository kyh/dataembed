"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { usePickShellFrame } from "#/components/app/shell-frame.ts";

import type { ViewChoice } from "./use-views.ts";

/**
 * Picks a view: a link to one that exists, a button for one it makes. The SQL editor brings the
 * rail, sidebars and tabs; any other shows alone.
 */
export const ViewPick = ({
  children,
  choice,
  className,
  current = false,
  disabled = false,
  onPick,
}: {
  children: ReactNode;
  choice: ViewChoice;
  className: string;
  current?: boolean;
  disabled?: boolean;
  onPick?: () => void;
}) => {
  const pickFrame = usePickShellFrame();

  const pick = () => {
    pickFrame(choice.id === "sql" ? "editor" : "page");
    onPick?.();
  };

  return "href" in choice ? (
    <Link
      href={choice.href}
      aria-current={current ? "page" : undefined}
      onNavigate={pick}
      className={className}
    >
      {children}
    </Link>
  ) : (
    <button
      type="button"
      aria-busy={choice.making}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) {
          choice.make();
          pick();
        }
      }}
      className={className}
    >
      {children}
    </button>
  );
};
