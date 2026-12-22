"use client";

import { webLink } from "@repo/contract/value/value-text";
import { useModLabel } from "@repo/ui/hooks/use-hotkey-label";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getIsModifierPressed } from "../../../lib/data-grid-dom.ts";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types.ts";
import { getTextCellValue } from "../../../lib/data-grid-values.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";
import { TextCellEditor } from "./text-cell-editor.tsx";

const BLOCKED_LINK_MESSAGE = "Not an http or https link";

const parseUrl = (text: string) => {
  const trimmed = text.trim();

  return trimmed === "" ? null : trimmed;
};

const TAP_POINTER_TYPES = new Set(["pen", "touch"]);

const onLinkMouseDown = (event: React.MouseEvent<HTMLAnchorElement>) => {
  if (event.button === 1) {
    event.preventDefault();
    event.stopPropagation();
  }
};

/**
 * A URL shown as a link, or as plain text when it isn't one. A plain click focuses the cell like
 * any other cell (so typing edits this cell); Ctrl/Cmd-click, middle-click or Ctrl/Cmd+Enter on
 * the focused cell opens it. On a touch screen (or with a pen), tapping the link opens it.
 */
export const UrlCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const isFocused = focus.kind === "focused";
  const value = getTextCellValue(cell.getValue<CellValue>());
  const link = webLink(value);
  const href = link?.kind === "link" ? link.href : undefined;
  const isBlocked = link?.kind === "blocked";
  const openHint = `${useModLabel()}-click to open`;

  const notifyBlocked = () => {
    cell.table.notify({ message: BLOCKED_LINK_MESSAGE, variant: "error" });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const isOpenShortcut = event.key === "Enter" && getIsModifierPressed(event);

    if (!isFocused || !isOpenShortcut) {
      return;
    }

    event.preventDefault();

    if (href !== undefined) {
      window.open(href, "_blank", "noopener,noreferrer");
    } else if (isBlocked) {
      notifyBlocked();
    }
  };

  const pointerTypeRef = React.useRef<string | null>(null);

  const onLinkPointerDown = (event: React.PointerEvent<HTMLAnchorElement>) => {
    pointerTypeRef.current = event.pointerType;
  };

  const onLinkClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const pointerType = pointerTypeRef.current;
    pointerTypeRef.current = null;
    const isTap = pointerType !== null && TAP_POINTER_TYPES.has(pointerType);

    if (!(isTap || getIsModifierPressed(event))) {
      event.preventDefault();

      return;
    }

    event.stopPropagation();

    if (isBlocked) {
      event.preventDefault();
      notifyBlocked();
    }
  };

  const onLinkAuxClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button === 1 && isBlocked) {
      event.preventDefault();
      notifyBlocked();
    }
  };

  if (focus.kind === "editing") {
    return (
      <DataGridCellWrapper<TData> {...props}>
        <TextCellEditor cell={cell} initialValue={value} parse={parseUrl} seed={focus.seed} />
      </DataGridCellWrapper>
    );
  }

  return (
    <DataGridCellWrapper<TData> {...props} onKeyDown={onKeyDown}>
      {link ? (
        <div data-slot="data-grid-cell-content" className="size-full overflow-hidden">
          <a
            tabIndex={-1}
            data-focused={isFocused && !isBlocked ? "" : undefined}
            data-invalid={isBlocked ? "" : undefined}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title={isBlocked ? BLOCKED_LINK_MESSAGE : openHint}
            className="truncate text-foreground underline decoration-foreground/25 underline-offset-[3px] hover:decoration-foreground/60 data-focused:text-foreground data-focused:decoration-foreground/50 data-invalid:cursor-not-allowed data-invalid:text-destructive data-invalid:decoration-destructive/50"
            onClick={onLinkClick}
            onMouseDown={onLinkMouseDown}
            onPointerDown={onLinkPointerDown}
            onAuxClick={onLinkAuxClick}
          >
            {value}
          </a>
        </div>
      ) : (
        <span data-slot="data-grid-cell-content">{value}</span>
      )}
    </DataGridCellWrapper>
  );
};
