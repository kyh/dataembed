"use client";

import type { Field, SelectOptionColor } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import { countLabel, mergeReferenceLabels } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { pluralize, pluralNoun } from "@repo/contract/text";
import { LoadMore, ReadFallback, useFieldValueContext, useHost } from "@repo/plugin-sdk/app";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { usePendingValues, withPendingValues } from "@repo/plugin-sdk/records";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Kanban, KanbanBoard, KanbanColumn, KanbanOverlay } from "@repo/ui/components/kanban";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";
import { EllipsisIcon, EyeOffIcon, LockIcon, PlusIcon } from "lucide-react";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import type { boardOptions, BoardOptions } from "../manifest.ts";
import { BoardCard, CardPreview } from "./board-card.tsx";
import type { BoardColumn } from "./columns.ts";
import {
  allColumnsOf,
  boardColumnsOf,
  cardFieldChoices,
  cardFieldsOf,
  columnKeyOf,
  MAX_BOARD_COLUMNS,
  MAX_CARD_FIELDS,
  shownColumns,
  withFieldHidden,
  withGroupBy,
  withGroupHidden,
} from "./columns.ts";
import type { BoardMoveFocus } from "./move-focus.ts";
import { createBoardMoveFocus } from "./move-focus.ts";
import { cardsOf, compareRows } from "./move.ts";
import { fieldsCardCantGive, NewCard, useAddCard } from "./new-card.tsx";
import type { ColumnListParams, ColumnPhase } from "./use-board-column.ts";
import {
  columnListOptions,
  useBoardColumn,
  useColumnsData,
  useNearScroller,
} from "./use-board-column.ts";
import type { LoadedColumn } from "./use-move-card.ts";
import { useMoveCard } from "./use-move-card.ts";

type BoardViewProps = ViewTypeProps<typeof boardOptions>;

const NO_CARDS: readonly DataRecord[] = [];

const DOT_CLASS_NAMES: Record<SelectOptionColor, string> = {
  amber: "bg-dot-amber",
  blue: "bg-dot-blue",
  gray: "bg-muted-foreground/60",
  green: "bg-dot-green",
  indigo: "bg-dot-indigo",
  orange: "bg-dot-orange",
  pink: "bg-dot-pink",
  purple: "bg-dot-purple",
  red: "bg-dot-red",
  teal: "bg-dot-teal",
};

const isSelect = (field: Field) => field.filterVariant === "select";

const canGroupBy = (field: Field) => isSelect(field) && !field.hidden;

const cardId = (card: DataRecord) => card.id;

const GroupBySelect = ({
  fields,
  onPick,
  value,
}: {
  fields: readonly Field[];
  onPick: (fieldId: string) => void;
  value: string | null;
}) => {
  const choices = fields
    .filter(canGroupBy)
    .map((field) => ({ label: field.label, value: field.id }));

  const chosen = fields.find((field) => field.id === value);

  return (
    <ItemSelect
      size="sm"
      aria-label="Group by"
      className="min-w-32"
      items={choices}
      placeholder="Group by"
      value={value}
      onValueChange={onPick}
    >
      {chosen ? `Group by: ${chosen.label}` : null}
    </ItemSelect>
  );
};

const MissingGroupBy = ({
  fields,
  onPick,
}: {
  fields: readonly Field[];
  onPick: (fieldId: string) => void;
}) => (
  <span className="flex flex-wrap items-center gap-2">
    This board&apos;s group-by field is gone.
    {fields.some(canGroupBy) ? (
      <GroupBySelect fields={fields} onPick={onPick} value={null} />
    ) : (
      <span>Add a select field to group by.</span>
    )}
  </span>
);

const listLabelOf = (label: string, phase: ColumnPhase, shown: number) => {
  switch (phase.kind) {
    case "loading": {
      return `${label}, loading`;
    }

    case "failed":
    case "unavailable": {
      return `${label}, not loaded`;
    }

    case "loaded": {
      return phase.total
        ? `${label}, ${countLabel(phase.total)} ${pluralNoun(phase.total.count, "card")}`
        : `${label}, ${pluralize(shown, "card")} shown`;
    }

    default: {
      return phase satisfies never;
    }
  }
};

interface ColumnProps {
  adding: boolean;
  columns: readonly BoardColumn[];
  context: FieldValueContext;
  cards: readonly DataRecord[];
  column: BoardColumn;
  fields: readonly Field[];
  movable: boolean;
  moveFocus: BoardMoveFocus;
  newCard: { add: (label: string) => Promise<void>; pending: boolean } | null;
  object: DataObject;
  onAddingChange: (adding: boolean) => void;
  onHide: () => void;
  onMove: (recordId: string, column: BoardColumn) => void;
  params: ColumnListParams;
  scroller: RefObject<HTMLDivElement | null>;
  titleOf: (card: DataRecord) => string;
}

const Column = ({
  adding,
  cards,
  column,
  columns,
  context,
  fields,
  movable,
  moveFocus,
  newCard,
  object,
  onAddingChange,
  onHide,
  onMove,
  params,
  scroller,
  titleOf,
}: ColumnProps) => {
  const { orpc } = useHost();
  const ref = useRef<HTMLDivElement>(null);
  const near = useNearScroller(ref, scroller);
  const phase = useBoardColumn(orpc, params, column, near);
  const listed = phase.kind === "unavailable" ? NO_CARDS : cards;
  const count = phase.kind === "loaded" && phase.total ? countLabel(phase.total) : null;
  let footer: ReactNode = null;

  if (newCard && adding) {
    footer = (
      <NewCard
        column={column}
        noun={object.labelSingular.toLowerCase()}
        onAdd={async (text) => {
          await newCard.add(text);
        }}
        onClose={() => {
          onAddingChange(false);
        }}
        pending={newCard.pending}
      />
    );
  } else if (newCard) {
    footer = (
      <Button
        variant="ghost"
        size="xs"
        className="justify-start px-2.5 text-muted-foreground"
        onClick={() => {
          onAddingChange(true);
        }}
      >
        <PlusIcon data-icon="inline-start" />
        New
      </Button>
    );
  }

  return (
    <KanbanColumn
      ref={ref}
      value={columnKeyOf(column)}
      className="h-full w-[85vw] max-w-72 shrink-0 snap-start"
    >
      <div className="flex h-8 items-center gap-2 ps-2.5 pe-1">
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rounded-full",
            column.color ? DOT_CLASS_NAMES[column.color] : "bg-muted-foreground/40",
          )}
        />
        <h3 className="min-w-0 truncate text-(length:--ui-text) font-medium">{column.label}</h3>
        {count !== null && count !== "" ? (
          <span className="rounded-md bg-background px-1.5 text-xs text-muted-foreground tabular-nums">
            {count}
          </span>
        ) : null}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={moveFocus.columnMenu(columnKeyOf(column))}
            aria-label={`${column.label} column options`}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-background/60 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <EllipsisIcon className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onClick={onHide}>
              <EyeOffIcon />
              Hide column
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {phase.kind === "loaded" ? null : (
        <ReadFallback
          className="px-1"
          loading={<Skeleton className="h-16 w-full shrink-0 rounded-lg" />}
          read={phase}
        />
      )}
      <ul
        aria-label={listLabelOf(column.label, phase, listed.length)}
        className="flex min-h-12 flex-1 flex-col gap-1 overflow-y-auto"
      >
        {listed.map((card) => (
          <BoardCard
            key={card.id}
            card={card}
            columns={columns}
            context={context}
            current={column}
            fields={fields}
            movable={movable}
            moveFocus={moveFocus}
            object={object}
            onMove={onMove}
            title={titleOf(card)}
          />
        ))}
      </ul>
      {phase.kind === "loaded" ? <LoadMore more={phase.more} /> : null}
      {footer}
    </KanbanColumn>
  );
};

const HiddenEmptyColumn = ({ column, params }: Pick<ColumnProps, "column" | "params">) => {
  const { orpc } = useHost();
  useBoardColumn(orpc, params, column, true);

  return null;
};

const Board = ({
  fields,
  config,
  groupBy,
  Header,
  object,
  onConfigChange,
  onOptionsChange,
  options,
  query,
}: BoardViewProps & { groupBy: Field; options: BoardOptions }) => {
  const host = useHost();
  const hideEmptyId = useId();
  const scroller = useRef<HTMLDivElement>(null);

  const label = useMemo(
    () => fields.find((field) => field.id === object.labelFieldId) ?? null,
    [fields, object.labelFieldId],
  );

  const labelId = label?.id ?? null;

  const cardFields = useMemo(
    () => cardFieldsOf(config, fields, groupBy.id, labelId),
    [config, fields, groupBy.id, labelId],
  );

  const { hiddenGroups } = options;

  const { capped, columns } = useMemo(
    () => boardColumnsOf(groupBy, { hiddenGroups }),
    [groupBy, hiddenGroups],
  );

  const fieldIds = [
    ...new Set([
      ...(label ? [label.id] : []),
      groupBy.id,
      ...cardFields.map((field) => field.id),
      ...query.sorts.map((sort) => sort.field),
    ]),
  ];

  const idsKey = fieldIds.join(",");

  const params = useMemo<ColumnListParams>(
    () => ({ fieldIds: idsKey.split(","), groupBy, object, query, workspace: host.slug }),
    [groupBy, host.slug, idsKey, object, query],
  );

  const loaded = useMemo<LoadedColumn[]>(
    () =>
      columns.map((column) => ({
        column,
        key: columnListOptions(host.orpc, params, column).queryKey,
      })),
    [columns, params, host.orpc],
  );

  const keys = useMemo(() => loaded.map((column) => column.key), [loaded]);
  const data = useColumnsData(keys);

  const totalOf = (column: BoardColumn) => {
    const index = loaded.findIndex((candidate) => candidate.column.value === column.value);

    return data[index]?.pages[0]?.total?.count ?? null;
  };

  const shown = shownColumns(columns, options, totalOf);

  const pending = usePendingValues(host.orpc, { object: object.id, workspace: host.slug });

  const cached = useMemo(
    () =>
      Object.fromEntries(
        loaded.map((column, index) => [
          columnKeyOf(column.column),
          cardsOf(data[index]).map((row) => withPendingValues(row, pending)),
        ]),
      ),
    [loaded, data, pending],
  );

  const [announcement, setAnnouncement] = useState("");
  const [addingTo, setAddingTo] = useState<string | null>(null);
  // oxlint-disable-next-line react/hook-use-state -- made once for the board's life: nothing sets it
  const [moveFocus] = useState(createBoardMoveFocus);

  const titleOf = useCallback(
    (card: DataRecord) => recordTitle(object, fields, card.values, host.fields.format),
    [object, fields, host.fields.format],
  );

  const labels = useMemo(
    () => mergeReferenceLabels(data.flatMap((pages) => pages?.pages ?? [])),
    [data],
  );

  const context = useFieldValueContext(labels);

  const move = useMoveCard({
    columns: loaded,
    compare: query.sorts.length > 0 ? compareRows(query.sorts) : null,
    groupBy,
    object,
    onMoved: moveFocus.moved,
  });

  const addCard = useAddCard({ columns: loaded, groupBy, object });

  const byKey = useMemo(
    () => new Map(loaded.map((column) => [columnKeyOf(column.column), column.column])),
    [loaded],
  );

  const cardWithId = useCallback(
    (recordId: string) =>
      Object.values(cached)
        .flat()
        .find((card) => card.id === recordId),
    [cached],
  );

  const titleById = useCallback(
    (recordId: string) => {
      const card = cardWithId(recordId);

      return card ? titleOf(card) : "Card";
    },
    [cardWithId, titleOf],
  );

  const columnLabelOf = useCallback((key: string) => byKey.get(key)?.label ?? "a column", [byKey]);

  const moveTo = useCallback(
    (recordId: string, column: BoardColumn) => {
      const card = cardWithId(recordId);
      moveFocus.follow(recordId, columnKeyOf(column));
      void move(recordId, column);
      setAnnouncement(`Moved ${card ? titleOf(card) : "the card"} to ${column.label}`);
    },
    [cardWithId, move, moveFocus, titleOf],
  );

  const movable = groupBy.writable.update;
  const asked = fieldsCardCantGive(fields, groupBy.id, labelId);
  const canAdd = groupBy.writable.create && label?.writable.create === true && asked.length === 0;
  const firstKey = shown[0] ? columnKeyOf(shown[0]) : null;
  const fieldChoices = cardFieldChoices(fields, cardFields, groupBy.id, label?.id ?? null);

  return (
    <>
      <Header
        add={
          canAdd && firstKey !== null
            ? {
                onClick: () => {
                  setAddingTo(firstKey);
                },
                pending: addCard.pending,
              }
            : undefined
        }
      >
        <GroupBySelect
          fields={fields}
          onPick={(groupById) => {
            onOptionsChange(withGroupBy(options, groupById));
          }}
          value={groupBy.id}
        />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
            Fields
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52">
            {fieldChoices.map(({ field, checked, disabled }) => (
              <DropdownMenuCheckboxItem
                key={field.id}
                checked={checked}
                disabled={disabled}
                onCheckedChange={(next) => {
                  onConfigChange((previous) => ({
                    ...previous,
                    columns: withFieldHidden(previous.columns, field.id, !next),
                  }));
                }}
              >
                {field.label}
              </DropdownMenuCheckboxItem>
            ))}
            {fieldChoices.some((choice) => choice.disabled) ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                Cards show {MAX_CARD_FIELDS} fields at most. Untick one to make room.
              </p>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
            Columns
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52">
            {allColumnsOf(groupBy).map((column) => (
              <DropdownMenuCheckboxItem
                key={columnKeyOf(column)}
                checked={!options.hiddenGroups.includes(column.value)}
                onCheckedChange={(checked) => {
                  onOptionsChange(withGroupHidden(options, column.value, !checked));
                }}
              >
                {column.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch
            id={hideEmptyId}
            size="sm"
            checked={options.hideEmptyGroups}
            onCheckedChange={(checked) => {
              onOptionsChange({ ...options, hideEmptyGroups: checked });
            }}
          />
          <label htmlFor={hideEmptyId}>Hide empty columns</label>
        </span>
        {movable ? null : (
          <Tooltip>
            <TooltipTrigger className="flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground">
              <LockIcon className="size-3" />
              Cards stay put
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {groupBy.label} can&apos;t be changed here, so cards can&apos;t move between columns.
            </TooltipContent>
          </Tooltip>
        )}
      </Header>
      {asked.length > 0 ? (
        <p className="px-4 py-2 text-xs text-muted-foreground">
          No new cards: a new {object.labelSingular.toLowerCase()} needs{" "}
          {new Intl.ListFormat("en", { type: "conjunction" }).format(
            asked.map((field) => field.label),
          )}
          , which a card can&apos;t give. Add one from the table.
        </p>
      ) : null}
      {capped ? (
        <p className="px-4 pb-2 text-xs text-muted-foreground">
          {groupBy.label} has more than {MAX_BOARD_COLUMNS} options: the board shows the first{" "}
          {MAX_BOARD_COLUMNS}.
        </p>
      ) : null}
      <output aria-live="polite" className="sr-only">
        {announcement}
      </output>
      <Kanban
        value={cached}
        getItemValue={cardId}
        onCardMove={async ({ card, to }) => {
          const column = byKey.get(to);

          if (column) {
            await move(card, column);
          }
        }}
        cardLabel={titleById}
        columnLabel={columnLabelOf}
      >
        {(cards) => (
          <>
            <div
              ref={scroller}
              className="min-h-0 flex-1 snap-x scroll-px-4 overflow-x-auto px-4 py-3"
            >
              <KanbanBoard className="h-full w-max min-w-full gap-3">
                {shown.map((column) => {
                  const key = columnKeyOf(column);

                  return (
                    <Column
                      key={key}
                      adding={addingTo === key}
                      cards={cards[key] ?? NO_CARDS}
                      column={column}
                      columns={columns}
                      context={context}
                      fields={cardFields}
                      movable={movable}
                      moveFocus={moveFocus}
                      newCard={
                        canAdd
                          ? {
                              add: async (text) => {
                                await addCard.add(column, label.id, text);
                              },
                              pending: addCard.pending,
                            }
                          : null
                      }
                      object={object}
                      onAddingChange={(adding) => {
                        setAddingTo(adding ? key : null);
                      }}
                      onHide={() => {
                        onOptionsChange(withGroupHidden(options, column.value, true));
                      }}
                      onMove={moveTo}
                      params={params}
                      scroller={scroller}
                      titleOf={titleOf}
                    />
                  );
                })}
              </KanbanBoard>
            </div>
            <KanbanOverlay>{(card) => <CardPreview title={titleById(card)} />}</KanbanOverlay>
          </>
        )}
      </Kanban>
      {columns
        .filter((column) => !shown.includes(column))
        .map((column) => (
          <HiddenEmptyColumn key={columnKeyOf(column)} column={column} params={params} />
        ))}
    </>
  );
};

export const BoardView = (props: BoardViewProps) => {
  const { fields, onOptionsChange, options, Original } = props;

  const groupBy =
    options === null
      ? undefined
      : fields.find((field) => field.id === options.groupBy && isSelect(field));

  if (options === null || !groupBy) {
    return (
      <Original
        notice={
          <MissingGroupBy
            fields={fields}
            onPick={(groupById) => {
              onOptionsChange(withGroupBy(options, groupById));
            }}
          />
        }
      />
    );
  }

  return <Board {...props} groupBy={groupBy} options={options} />;
};
