/**
 * A board's layout, pure: its columns (the group-by field's options, then the records holding
 * none of them), the fields its cards show, and what hiding a column or a field changes.
 */
import type { Attribute, SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type { ViewColumn, ViewSharedConfig } from "@repo/contract/crm/view-schema";

import type { BoardOptions } from "../manifest";

/** One column: an option of the group-by field, or (`value: null`) the records holding none. */
export interface BoardColumn {
  color: SelectOptionColor | null;
  label: string;
  /** Unique on the board: the option's value, or null. */
  value: string | null;
}

/** At most this many option columns are shown (each pages its own records). */
export const MAX_BOARD_COLUMNS = 50;
/** A card shows at most this many fields besides its title. */
export const MAX_CARD_FIELDS = 6;

/** Every column of the board, in the field's option order, "No <field>" last. */
export const allColumnsOf = (groupBy: Attribute): BoardColumn[] => [
  ...(groupBy.config.options ?? []).map((option) => ({
    color: option.color,
    label: option.label,
    value: option.value,
  })),
  { color: null, label: `No ${groupBy.label}`, value: null },
];

/** The columns the board shows: every column but the hidden ones (`hiddenGroups`). */
export const boardColumnsOf = (
  groupBy: Attribute,
  options: Pick<BoardOptions, "hiddenGroups">,
): BoardColumn[] => {
  const hidden = new Set(options.hiddenGroups);
  return allColumnsOf(groupBy).filter((column) => !hidden.has(column.value));
};

/**
 * The columns left once empty ones are hidden (`hideEmptyGroups`): a column whose total isn't
 * known yet (not loaded, or not counted) stays.
 */
export const shownColumns = (
  columns: readonly BoardColumn[],
  options: Pick<BoardOptions, "hideEmptyGroups">,
  totalOf: (column: BoardColumn) => number | null,
): BoardColumn[] =>
  options.hideEmptyGroups ? columns.filter((column) => totalOf(column) !== 0) : [...columns];

/** The `records.list` group of one column. */
export const groupOf = (groupBy: Pick<Attribute, "id">, column: Pick<BoardColumn, "value">) => ({
  attributeId: groupBy.id,
  value: column.value,
});

/** A column's id on the board (dnd-kit's): its value, or a key no option value can be. */
export const columnKeyOf = (column: Pick<BoardColumn, "value">) =>
  column.value === null ? "\u0000none" : `option:${column.value}`;

/** The options with a column hidden (`hidden`) or shown again. */
export const withGroupHidden = (
  options: BoardOptions,
  value: string | null,
  hidden: boolean,
): BoardOptions => {
  const others = options.hiddenGroups.filter((candidate) => candidate !== value);
  return { ...options, hiddenGroups: hidden ? [...others, value] : others };
};

/**
 * Whether cards can show the attribute: it is visible, and not the record's key (an id the card
 * links by), the title or the group-by.
 */
const isCardField = (attribute: Attribute, groupById: string, labelId: string | null) =>
  !attribute.isHidden &&
  !attribute.isPrimaryKey &&
  attribute.id !== groupById &&
  attribute.id !== labelId;

/**
 * The attributes cards show, in the view's column order (attributes it doesn't list after the
 * listed ones, as the table shows them): the visible ones, minus the title and the group-by
 * field, at most six.
 */
export const cardFieldsOf = (
  config: Pick<ViewSharedConfig, "columns">,
  attributes: readonly Attribute[],
  groupById: string,
  labelId: string | null,
): Attribute[] => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const listed = new Set(config.columns.map((column) => column.attributeId));
  const ordered = [
    ...config.columns.flatMap((column) => {
      const attribute = byId.get(column.attributeId);
      return attribute && !column.hidden ? [attribute] : [];
    }),
    ...attributes.filter((attribute) => !listed.has(attribute.id)),
  ];
  return ordered
    .filter((attribute) => isCardField(attribute, groupById, labelId))
    .slice(0, MAX_CARD_FIELDS);
};

/**
 * What the Fields menu offers: each field cards can show, ticked when they do (`shown`). Once
 * cards are full the others are disabled: what keeps them off is the limit, not `hidden`, so a
 * tick would change nothing, or push a shown field off.
 */
export const cardFieldChoices = (
  attributes: readonly Attribute[],
  shown: readonly Attribute[],
  groupById: string,
  labelId: string | null,
) => {
  const full = shown.length >= MAX_CARD_FIELDS;
  return attributes
    .filter((attribute) => isCardField(attribute, groupById, labelId))
    .map((attribute) => {
      const checked = shown.some((field) => field.id === attribute.id);
      return { attribute, checked, disabled: full && !checked };
    });
};

/**
 * The view's columns with one attribute hidden or shown: the shared config the table reads too,
 * so a field hidden from the cards is hidden from the table.
 */
export const withFieldHidden = (
  columns: readonly ViewColumn[],
  attributeId: string,
  hidden: boolean,
): ViewColumn[] =>
  columns.some((column) => column.attributeId === attributeId)
    ? columns.map((column) => (column.attributeId === attributeId ? { ...column, hidden } : column))
    : [...columns, { attributeId, hidden }];
