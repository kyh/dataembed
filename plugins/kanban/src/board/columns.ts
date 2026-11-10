import type { Attribute, SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type { ViewColumn, ViewSharedConfig } from "@repo/contract/crm/view-schema";

import type { BoardOptions } from "../manifest";

/** One column: an option of the group-by field, or (`value: null`) the records holding none. */
export interface BoardColumn {
  color: SelectOptionColor | null;
  label: string;
  value: string | null;
}

/** Each column pages its own records. */
export const MAX_BOARD_COLUMNS = 50;
export const MAX_CARD_FIELDS = 6;

export const allColumnsOf = (groupBy: Attribute): BoardColumn[] => [
  ...(groupBy.config.options ?? []).map((option) => ({
    color: option.color,
    label: option.label,
    value: option.value,
  })),
  { color: null, label: `No ${groupBy.label}`, value: null },
];

/** The columns a board shows; `capped`: more options than MAX_BOARD_COLUMNS were left out. */
export interface BoardColumns {
  capped: boolean;
  columns: BoardColumn[];
}

/** The columns not hidden: past MAX_BOARD_COLUMNS options, the first ones and No value. */
export const boardColumnsOf = (
  groupBy: Attribute,
  options: Pick<BoardOptions, "hiddenGroups">,
): BoardColumns => {
  const hidden = new Set(options.hiddenGroups);
  const visible = allColumnsOf(groupBy).filter((column) => !hidden.has(column.value));
  const optionColumns = visible.filter((column) => column.value !== null);
  if (optionColumns.length <= MAX_BOARD_COLUMNS) {
    return { capped: false, columns: visible };
  }
  return {
    capped: true,
    columns: [
      ...optionColumns.slice(0, MAX_BOARD_COLUMNS),
      ...visible.filter((column) => column.value === null),
    ],
  };
};

export const shownColumns = (
  columns: readonly BoardColumn[],
  options: Pick<BoardOptions, "hideEmptyGroups">,
  totalOf: (column: BoardColumn) => number | null,
): BoardColumn[] =>
  options.hideEmptyGroups ? columns.filter((column) => totalOf(column) !== 0) : [...columns];

export const groupOf = (groupBy: Pick<Attribute, "id">, column: Pick<BoardColumn, "value">) => ({
  attributeId: groupBy.id,
  value: column.value,
});

export const columnKeyOf = (column: Pick<BoardColumn, "value">) =>
  column.value === null ? "\u0000none" : `option:${column.value}`;

export const withGroupHidden = (
  options: BoardOptions,
  value: string | null,
  hidden: boolean,
): BoardOptions => {
  const others = options.hiddenGroups.filter((candidate) => candidate !== value);
  return { ...options, hiddenGroups: hidden ? [...others, value] : others };
};

/** The record's key is left out: the card links by it. */
const isCardField = (attribute: Attribute, groupById: string, labelId: string | null) =>
  !attribute.isHidden &&
  !attribute.isPrimaryKey &&
  attribute.id !== groupById &&
  attribute.id !== labelId;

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
 * Once cards are full the unticked fields are disabled: the limit keeps them off, not `hidden`, so
 * a tick would change nothing.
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

/** Writes the shared config, so a field hidden from the cards is hidden from the table too. */
export const withFieldHidden = (
  columns: readonly ViewColumn[],
  attributeId: string,
  hidden: boolean,
): ViewColumn[] =>
  columns.some((column) => column.attributeId === attributeId)
    ? columns.map((column) => (column.attributeId === attributeId ? { ...column, hidden } : column))
    : [...columns, { attributeId, hidden }];
