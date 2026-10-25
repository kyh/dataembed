"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { cn } from "cn";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getTextCellValue, getUrlHref } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { useEditableTextCell } from "./use-editable-text-cell";

const DANGEROUS_URL_MESSAGE =
  "This URL uses a blocked protocol (javascript:, data:, vbscript:, file:)";

const parseUrl = (text: string) => {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
};

const getIsApplePlatform = () => /Mac|iPhone|iPad/u.test(navigator.userAgent);

/** Pointers without modifier keys or a middle button: a tap on the link opens it. */
const TAP_POINTER_TYPES = new Set(["pen", "touch"]);

/**
 * A URL shown as a link. A plain click focuses the cell like any other cell (so typing edits
 * this cell); Ctrl/Cmd-click, middle-click or Ctrl/Cmd+Enter on the focused cell opens it. On a
 * touch screen (or with a pen), tapping the link opens it.
 */
export const UrlCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, isFocused } = props;
  const value = getTextCellValue(cell.getValue<CellValue>());
  const href = getUrlHref(value);
  const isDangerous = value !== "" && href === "";
  const isHydrated = useIsHydrated();
  const openHint = isHydrated && getIsApplePlatform() ? "⌘-click to open" : "Ctrl-click to open";
  const { contentRef, onBlur, onWrapperKeyDown } = useEditableTextCell({
    cellProps: props,
    initialValue: value,
    parse: parseUrl,
  });

  const notifyDangerous = React.useCallback(() => {
    cell.table.notify({ message: DANGEROUS_URL_MESSAGE, variant: "error" });
  }, [cell]);

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const isOpenShortcut = event.key === "Enter" && (event.ctrlKey || event.metaKey);
      if (isEditing || !isFocused || !isOpenShortcut) {
        onWrapperKeyDown(event);
        return;
      }
      event.preventDefault();
      if (href) {
        window.open(href, "_blank", "noopener,noreferrer");
      } else if (isDangerous) {
        notifyDangerous();
      }
    },
    [href, isDangerous, isEditing, isFocused, notifyDangerous, onWrapperKeyDown],
  );

  // The pointer that pressed the link last; its click opens the link when it was a tap.
  const pointerTypeRef = React.useRef<string | null>(null);

  const onLinkPointerDown = React.useCallback((event: React.PointerEvent<HTMLAnchorElement>) => {
    pointerTypeRef.current = event.pointerType;
  }, []);

  const onLinkClick = React.useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      const pointerType = pointerTypeRef.current;
      pointerTypeRef.current = null;
      const isTap = pointerType !== null && TAP_POINTER_TYPES.has(pointerType);
      if (!(isTap || event.ctrlKey || event.metaKey)) {
        // A plain click selects the cell (the grid's click handler); it doesn't navigate.
        event.preventDefault();
        return;
      }
      // A tap or Ctrl/Cmd-click opens the link, without toggling the cell in the grid's selection.
      event.stopPropagation();
      if (isDangerous) {
        event.preventDefault();
        notifyDangerous();
      }
    },
    [isDangerous, notifyDangerous],
  );

  const onLinkMouseDown = React.useCallback((event: React.MouseEvent<HTMLAnchorElement>) => {
    // Middle-click opens the link (the browser's default on release); it neither starts a cell
    // drag nor moves focus to this cell.
    if (event.button === 1) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  const onLinkAuxClick = React.useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.button === 1 && isDangerous) {
        event.preventDefault();
        notifyDangerous();
      }
    },
    [isDangerous, notifyDangerous],
  );

  return (
    <DataGridCellWrapper<TData> {...props} onKeyDown={onKeyDown}>
      {!isEditing && value ? (
        <div data-slot="data-grid-cell-content" className="size-full overflow-hidden">
          <a
            tabIndex={-1}
            data-focused={isFocused && !isDangerous ? "" : undefined}
            data-invalid={isDangerous ? "" : undefined}
            href={href || undefined}
            target="_blank"
            rel="noopener noreferrer"
            title={isDangerous ? DANGEROUS_URL_MESSAGE : openHint}
            className="truncate text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary/60 data-focused:text-foreground data-focused:decoration-foreground/50 data-invalid:cursor-not-allowed data-invalid:text-destructive data-invalid:decoration-destructive/50"
            onClick={onLinkClick}
            onMouseDown={onLinkMouseDown}
            onPointerDown={onLinkPointerDown}
            onAuxClick={onLinkAuxClick}
          >
            {value}
          </a>
        </div>
      ) : (
        <div
          key={isEditing ? "editing" : "display"}
          role={isEditing ? "textbox" : undefined}
          aria-label={isEditing ? getColumnLabel(cell.column) : undefined}
          data-slot="data-grid-cell-content"
          contentEditable={isEditing}
          suppressContentEditableWarning
          tabIndex={-1}
          ref={contentRef}
          onBlur={isEditing ? onBlur : undefined}
          className={cn("size-full overflow-hidden outline-none", {
            "whitespace-nowrap **:inline **:whitespace-nowrap [&_br]:hidden": isEditing,
          })}
        />
      )}
    </DataGridCellWrapper>
  );
};
