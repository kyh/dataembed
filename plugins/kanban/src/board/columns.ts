import type { Field, SelectOptionColor } from "@repo/contract/field/field-schema";
import type { ViewColumn, ViewCommonConfig } from "@repo/contract/view/view-schema";

import type { BoardOptions } from "../manifest.ts";

/** One column: an option of the group-by field, or (`value: null`) the records holding none. */
export interface BoardColumn {
  color: SelectOptionColor | null;
  label: string;
  value: string | null;
}

/** Each column pages its own records. */
export const MAX_BOARD_COLUMNS = 50;
export const MAX_CARD_FIELDS = 6;

export const allColumnsOf = (groupBy: Field) =>
  [
    ...(groupBy.config.options ?? []).map((option) => ({
      color: option.color,
      label: option.label,
      value: option.value,
    })),
    { color: null, label: `No ${groupBy.label}`, value: null },
  ] satisfies BoardColumn[];

interface BoardColumns {
  capped: boolean;
  columns: BoardColumn[];
}

/** The columns not hidden: past MAX_BOARD_COLUMNS options, the first ones and No value. */
export const boardColumnsOf = (groupBy: Field, options: Pick<BoardOptions, "hiddenGroups">) => {
  const hidden = new Set(options.hiddenGroups);
  const visible = allColumnsOf(groupBy).filter((column) => !hidden.has(column.value));
  const optionColumns = visible.filter((column) => column.value !== null);

  if (optionColumns.length <= MAX_BOARD_COLUMNS) {
    return { capped: false, columns: visible } satisfies BoardColumns;
  }

  return {
    capped: true,
    columns: [
      ...optionColumns.slice(0, MAX_BOARD_COLUMNS),
      ...visible.filter((column) => column.value === null),
    ],
  } satisfies BoardColumns;
};

export const shownColumns = (
  columns: readonly BoardColumn[],
  options: Pick<BoardOptions, "hideEmptyGroups">,
  totalOf: (column: BoardColumn) => number | null,
) => (options.hideEmptyGroups ? columns.filter((column) => totalOf(column) !== 0) : [...columns]);

export const columnKeyOf = (column: Pick<BoardColumn, "value">) =>
  column.value === null ? "\u0000none" : `option:${column.value}`;

/** The columns hidden were the old field's values, so the new field starts with all shown. */
export const withGroupBy = (options: BoardOptions | null, groupBy: string) => ({
  ...options,
  groupBy,
  hiddenGroups: [],
});

export const withGroupHidden = (options: BoardOptions, value: string | null, hidden: boolean) => {
  const others = options.hiddenGroups.filter((candidate) => candidate !== value);

  return { ...options, hiddenGroups: hidden ? [...others, value] : others };
};

const isCardField = (field: Field, groupById: string, labelId: string | null) =>
  !field.hidden && !field.isPrimaryKey && field.id !== groupById && field.id !== labelId;

export const cardFieldsOf = (
  config: Pick<ViewCommonConfig, "columns">,
  fields: readonly Field[],
  groupById: string,
  labelId: string | null,
) => {
  const byId = new Map(fields.map((field) => [field.id, field]));
  const listed = new Set(config.columns.map((column) => column.field));

  const ordered = [
    ...config.columns.flatMap((column) => {
      const field = byId.get(column.field);

      return field && !column.hidden ? [field] : [];
    }),
    ...fields.filter((field) => !listed.has(field.id)),
  ];

  return ordered
    .filter((field) => isCardField(field, groupById, labelId))
    .slice(0, MAX_CARD_FIELDS);
};

/**
 * Once cards are full the unticked fields are disabled: the limit keeps them off, not `hidden`, so
 * a tick would change nothing.
 */
export const cardFieldChoices = (
  fields: readonly Field[],
  shown: readonly Field[],
  groupById: string,
  labelId: string | null,
) => {
  const full = shown.length >= MAX_CARD_FIELDS;

  return fields.flatMap((field) => {
    if (!isCardField(field, groupById, labelId)) {
      return [];
    }

    const checked = shown.some((shownField) => shownField.id === field.id);

    return [{ field, checked, disabled: full && !checked }];
  });
};

/** Writes the common config, so a field hidden from the cards is hidden from the table too. */
export const withFieldHidden = (
  columns: readonly ViewColumn[],
  fieldId: string,
  hidden: boolean,
) =>
  columns.some((column) => column.field === fieldId)
    ? columns.map((column) => (column.field === fieldId ? { ...column, hidden } : column))
    : [...columns, { field: fieldId, hidden }];
