import type { CellSelectOption } from "../../../lib/data-grid-types.ts";

/** The cell's inline padding (px-3), so an editor can line up with the cell's side. */
export const CELL_PADDING = 12;

/** The cell's block padding (py-2), so an editor can line up with the cell's top. */
export const CELL_BLOCK_PADDING = 8;

/** A popover `sideOffset` that overlaps the cell: the editor's top edge sits on the cell's. */
export const coverAnchor = ({ anchor }: { anchor: { height: number } }) => -anchor.height;

/** The options of a select column whose meta has none (stable, so memos keep working). */
export const NO_OPTIONS: CellSelectOption[] = [];
