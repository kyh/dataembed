import type { RowData, Table } from "@tanstack/react-table";
import type * as React from "react";

import { getColumnsWidth } from "./data-grid-columns";
import type { DataGridFeatures } from "./data-grid-features";

/** DOM helpers for focus, scrolling, measuring and text editing inside the grid. */

const SCROLLBAR_HITBOX_SIZE = 16;
const ATTRIBUTE_ESCAPE_PATTERN = /["\\]/gu;

/** Popovers/menus that belong to the grid; clicks inside them don't count as "outside". */
const GRID_POPOVER_SELECTOR = [
  "[data-grid-cell-editor]",
  "[data-grid-popover]",
  "[data-slot='dropdown-menu-content']",
  "[data-slot='popover-content']",
  "[data-slot='select-content']",
  "[data-slot='faceted-content']",
].join(", ");

const escapeAttributeValue = (value: string) => value.replace(ATTRIBUTE_ESCAPE_PATTERN, "\\$&");

export const getCellElement = (
  container: HTMLElement,
  rowId: string,
  columnId: string,
): HTMLElement | null =>
  container.querySelector<HTMLElement>(
    `[data-row-id="${escapeAttributeValue(rowId)}"][data-column-id="${escapeAttributeValue(columnId)}"]`,
  );

/** The element that should receive focus for a cell: the cell wrapper, or a utility cell's control. */
export const getCellFocusTarget = (cellElement: HTMLElement): HTMLElement => {
  if (cellElement.dataset.slot === "data-grid-cell-wrapper") {
    return cellElement;
  }
  return (
    cellElement.querySelector<HTMLElement>('button, a[href], [role="checkbox"]') ?? cellElement
  );
};

export const getIsInPopover = (element: Element | null): boolean =>
  element ? element.closest(GRID_POPOVER_SELECTOR) !== null : false;

export const getIsPointOnScrollbar = (
  container: HTMLElement | null,
  clientX: number,
  clientY: number,
): boolean => {
  if (!container) {
    return false;
  }
  const rect = container.getBoundingClientRect();
  const isRtl = getComputedStyle(container).direction === "rtl";

  if (container.scrollHeight > container.clientHeight) {
    const edgeDistance = isRtl ? clientX - rect.left : rect.right - clientX;
    if (edgeDistance >= 0 && edgeDistance <= SCROLLBAR_HITBOX_SIZE) {
      return true;
    }
  }
  if (container.scrollWidth > container.clientWidth) {
    const edgeDistance = rect.bottom - clientY;
    if (edgeDistance >= 0 && edgeDistance <= SCROLLBAR_HITBOX_SIZE) {
      return true;
    }
  }
  return false;
};

export const getIsEventOnScrollbar = (event: React.MouseEvent<HTMLElement>): boolean =>
  getIsPointOnScrollbar(
    event.currentTarget.closest<HTMLElement>('[data-slot="data-grid"]'),
    event.clientX,
    event.clientY,
  );

interface ScrollCellIntoViewParams<TData extends RowData> {
  container: HTMLElement;
  isRtl: boolean;
  table: Table<DataGridFeatures, TData>;
  targetCell: HTMLElement;
  viewportOffset: number;
}

/** Scrolls horizontally so a cell is fully visible between the pinned column groups. */
export const scrollCellIntoView = <TData extends RowData>({
  container,
  isRtl,
  table,
  targetCell,
  viewportOffset,
}: ScrollCellIntoViewParams<TData>): void => {
  const { columnId } = targetCell.dataset;
  if (columnId && table.getColumn(columnId)?.getIsPinned()) {
    return;
  }

  const containerRect = container.getBoundingClientRect();
  const cellRect = targetCell.getBoundingClientRect();
  const isActuallyRtl = isRtl || container.scrollLeft < 0;
  const startPinnedWidth = getColumnsWidth(table.getStartVisibleLeafColumns());
  const endPinnedWidth = getColumnsWidth(table.getEndVisibleLeafColumns());

  const viewportLeft =
    containerRect.left + (isActuallyRtl ? endPinnedWidth : startPinnedWidth) + viewportOffset;
  const viewportRight =
    containerRect.right - (isActuallyRtl ? startPinnedWidth : endPinnedWidth) - viewportOffset;

  if (cellRect.right > viewportRight) {
    container.scrollLeft += cellRect.right - viewportRight;
  } else if (cellRect.left < viewportLeft) {
    container.scrollLeft -= viewportLeft - cellRect.left;
  }
};

interface ColumnFitSizeParams {
  columnId: string;
  gridElement: HTMLElement;
  maxSize: number;
  minSize: number;
  /** Measured content width for cells whose content is laid out by the grid (badge lists). */
  wrapperContentSize?: number;
}

/** Measures a column's widest rendered cell, for "fit to content" on resizer double-click. */
export const getColumnFitSize = ({
  columnId,
  gridElement,
  maxSize,
  minSize,
  wrapperContentSize = 0,
}: ColumnFitSizeParams): number | null => {
  const cellElements = gridElement.querySelectorAll<HTMLElement>(
    `:is([data-slot="data-grid-header-cell"], [data-slot="data-grid-cell"])[data-column-id="${CSS.escape(columnId)}"]`,
  );
  if (cellElements.length === 0) {
    return null;
  }

  let cellChromeSize = 0;
  for (const cellElement of cellElements) {
    const wrapperElement = cellElement.querySelector<HTMLElement>(
      '[data-slot="data-grid-cell-wrapper"]',
    );
    if (wrapperElement) {
      cellChromeSize = cellElement.getBoundingClientRect().width - wrapperElement.clientWidth;
      break;
    }
  }

  const measurer = document.createElement("div");
  measurer.setAttribute("aria-hidden", "true");
  Object.assign(measurer.style, {
    alignItems: "flex-start",
    contain: "layout style",
    display: "flex",
    flexDirection: "column",
    insetInlineStart: "0",
    pointerEvents: "none",
    position: "absolute",
    top: "0",
    visibility: "hidden",
  });

  for (const cellElement of cellElements) {
    const clone = cellElement.cloneNode(true);
    if (!(clone instanceof HTMLElement)) {
      continue;
    }
    clone.removeAttribute("id");
    Object.assign(clone.style, {
      maxWidth: "none",
      minWidth: "0",
      position: "static",
      width: "max-content",
    });
    for (const element of clone.querySelectorAll<HTMLElement>("*")) {
      element.style.whiteSpace = "nowrap";
      element.style.flexWrap = "nowrap";
      element.style.webkitLineClamp = "unset";
    }
    measurer.append(clone);
  }

  gridElement.append(measurer);
  let contentSize = wrapperContentSize > 0 ? wrapperContentSize + cellChromeSize : 0;
  for (const clone of measurer.children) {
    contentSize = Math.max(contentSize, clone.getBoundingClientRect().width);
  }
  measurer.remove();

  return Math.min(maxSize, Math.max(minSize, Math.ceil(contentSize)));
};

/**
 * Inserts text through the browser's editing pipeline so it lands on the undo stack, falling
 * back to a direct edit plus a synthetic `input` event.
 */
const execInsertText = (text: string): boolean => document.execCommand("insertText", false, text);

const dispatchInsertTextInput = (element: HTMLElement, text: string) => {
  element.dispatchEvent(
    new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }),
  );
};

export const insertTextAtSelection = (
  element: HTMLInputElement | HTMLTextAreaElement,
  text: string,
): void => {
  const start = element.selectionStart ?? element.value.length;
  const end = element.selectionEnd ?? start;
  element.focus();
  element.setSelectionRange(start, end);

  const valueBeforeInsert = element.value;
  if (execInsertText(text) && element.value !== valueBeforeInsert) {
    return;
  }
  element.setRangeText(text, start, end, "end");
  dispatchInsertTextInput(element, text);
};

export const moveCaretToEnd = (element: HTMLElement): void => {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(range);
  element.scrollLeft =
    getComputedStyle(element).direction === "rtl" ? -element.scrollWidth : element.scrollWidth;
};

/** Replaces a contentEditable element's text (used when typing starts editing a cell). */
export const replaceEditableText = (element: HTMLElement, text: string): void => {
  element.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(element);
  selection?.removeAllRanges();
  selection?.addRange(range);

  const textBeforeInsert = element.textContent;
  if (execInsertText(text) && element.textContent !== textBeforeInsert) {
    return;
  }
  element.textContent = text;
  moveCaretToEnd(element);
  dispatchInsertTextInput(element, text);
};

/** Whether a key event comes from a text field (where app shortcuts must not fire). */
export const getIsEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement);
