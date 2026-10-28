import type { CellSelectOption } from "../../../lib/data-grid-types";

/** Constants shared by the cells' popover editors. */

/** The cell's horizontal padding (px-2), so an editor can line up with the cell edge. */
export const CELL_PADDING = 8;

/** A popover `sideOffset` that overlaps the cell: the editor's top edge sits on the cell's. */
export const coverAnchor = ({ anchor }: { anchor: { height: number } }): number => -anchor.height;

/** The options of a select column whose meta has none (stable, so memos keep working). */
export const NO_OPTIONS: CellSelectOption[] = [];
