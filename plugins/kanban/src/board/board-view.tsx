"use client";

import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { EllipsisIcon, EyeOffIcon, LockIcon, PlusIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Kanban, KanbanBoard, KanbanColumn, KanbanOverlay } from "@repo/ui/components/kanban";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";

import type { Attribute, SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { countLabel, pluralize } from "@repo/contract/text";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import type { FieldValueContext } from "@repo/plugin-sdk/contributions/field-type-app";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";

import type { boardOptions, BoardOptions } from "../manifest";
import { BoardCard, CardPreview } from "./board-card";
import type { BoardColumn } from "./columns";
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
  withGroupHidden,
} from "./columns";
import type { ColumnPages } from "./move";
import { cardsOf, compareRows } from "./move";
import type { MoveFocus } from "./move-focus";
import { createMoveFocus } from "./move-focus";
import { NewCard, useAddCard } from "./new-card";
import type { ColumnListParams, ColumnPhase } from "./use-board-column";
import {
  columnListOptions,
  useBoardColumn,
  useColumnsData,
  useNearViewport,
} from "./use-board-column";
import type { LoadedColumn } from "./use-move-card";
import { useMoveCard } from "./use-move-card";

type BoardViewProps = ViewTypeProps<typeof boardOptions>;

const NO_CARDS: readonly RecordRow[] = [];

/** A column's dot per option color (whole class names, so Tailwind sees them). */
const DOT_CLASS_NAMES: Record<SelectOptionColor, string> = {
  amber: "bg-amber-500",
  blue: "bg-blue-500",
  gray: "bg-gray-400",
  green: "bg-green-500",
  indigo: "bg-indigo-500",
  orange: "bg-orange-500",
  pink: "bg-pink-500",
  purple: "bg-purple-500",
  red: "bg-red-500",
  teal: "bg-teal-500",
};

const isSelect = (attribute: Attribute) => attribute.filterVariant === "select";

/** What the picker offers; a hidden select keeps grouping a board that already uses it. */
const canGroupBy = (attribute: Attribute) => isSelect(attribute) && !attribute.isHidden;

const cardId = (card: RecordRow) => card.id;

const mergedLabels = (data: readonly (ColumnPages | undefined)[]): ReferenceLabels => {
  const merged: ReferenceLabels = {};
  for (const page of data.flatMap((pages) => pages?.pages ?? [])) {
    for (const [objectId, labels] of Object.entries(page.referenceLabels)) {
      merged[objectId] = { ...merged[objectId], ...labels };
    }
  }
  return merged;
};

const GroupBySelect = ({
  attributes,
  label = "Group by",
  onPick,
  value,
}: {
  attributes: readonly Attribute[];
  label?: string;
  onPick: (attributeId: string) => void;
  value: string | null;
}) => {
  const choices = attributes.filter(canGroupBy);
  const chosen = attributes.find((attribute) => attribute.id === value);
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onPick(next);
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="min-w-32">
        <SelectValue placeholder={label}>{chosen ? `${label}: ${chosen.label}` : null}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {choices.map((attribute) => (
          <SelectItem key={attribute.id} value={attribute.id}>
            {attribute.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const MissingGroupBy = ({
  attributes,
  onPick,
}: {
  attributes: readonly Attribute[];
  onPick: (attributeId: string) => void;
}) => (
  <span className="flex flex-wrap items-center gap-2">
    This board&apos;s group-by field is gone.
    {attributes.some(canGroupBy) ? (
      <GroupBySelect attributes={attributes} label="Group by" onPick={onPick} value={null} />
    ) : (
      <span>Add a select field to group by.</span>
    )}
  </span>
);

/** What the column's list is called: its known total, or why it has none yet. */
const listLabelOf = (label: string, phase: ColumnPhase, shown: number) => {
  switch (phase.kind) {
    case "idle":
    case "loading": {
      return `${label}, loading`;
    }
    case "failed":
    case "unavailable": {
      return `${label}, not loaded`;
    }
    case "loaded": {
      return phase.total
        ? `${label}, ${pluralize(phase.total.count, "card")}`
        : `${label}, ${pluralize(shown, "card")} shown`;
    }
    default: {
      return phase satisfies never;
    }
  }
};

/** In place of cards not read yet: a skeleton, or why they couldn't be (Try again if it helps). */
const ColumnUnread = ({ phase }: { phase: Exclude<ColumnPhase, { kind: "loaded" }> }) => {
  switch (phase.kind) {
    case "idle":
    case "loading": {
      return <Skeleton className="h-16 w-full shrink-0 rounded-lg" />;
    }
    case "failed":
    case "unavailable": {
      return <ReadFallback className="px-0.5" read={phase} />;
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
  cards: readonly RecordRow[];
  column: BoardColumn;
  fields: readonly Attribute[];
  movable: boolean;
  moveFocus: MoveFocus;
  newCard: { add: (label: string) => Promise<void>; pending: boolean } | null;
  onAddingChange: (adding: boolean) => void;
  onHide: () => void;
  onMove: (recordId: string, column: BoardColumn) => void;
  params: ColumnListParams;
  titleOf: (card: RecordRow) => string;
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
  onAddingChange,
  onHide,
  onMove,
  params,
  titleOf,
}: ColumnProps) => {
  const { orpc } = useHost();
  const ref = useRef<HTMLDivElement>(null);
  const near = useNearViewport(ref);
  const phase = useBoardColumn(orpc, params, column, near);
  const count = countLabel(phase.kind === "loaded" ? phase.total : null, true);
  const more = phase.kind === "loaded" ? phase.more : null;
  let footer: ReactNode = null;
  if (newCard && adding) {
    footer = (
      <NewCard
        column={column}
        noun={context.object.labelSingular.toLowerCase()}
        onAdd={(text) => newCard.add(text)}
        onClose={() => onAddingChange(false)}
        pending={newCard.pending}
      />
    );
  } else if (newCard) {
    footer = (
      <Button
        variant="ghost"
        size="xs"
        className="justify-start text-muted-foreground"
        onClick={() => onAddingChange(true)}
      >
        <PlusIcon />
        New
      </Button>
    );
  }
  return (
    <KanbanColumn
      ref={ref}
      value={columnKeyOf(column)}
      className="h-full w-[85vw] max-w-72 shrink-0 snap-start gap-2"
    >
      <div className="flex items-center gap-2 px-0.5">
        <span
          aria-hidden="true"
          className={cn(
            "size-2 shrink-0 rounded-full",
            column.color ? DOT_CLASS_NAMES[column.color] : "bg-muted-foreground/40",
          )}
        />
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{column.label}</h3>
        {count ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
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
      {phase.kind === "loaded" ? null : <ColumnUnread phase={phase} />}
      <ul
        aria-label={listLabelOf(column.label, phase, cards.length)}
        className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto"
      >
        {cards.map((card) => (
          <BoardCard
            key={card.id}
            card={card}
            columns={columns}
            context={context}
            current={column}
            fields={fields}
            movable={movable}
            moveFocus={moveFocus}
            onMove={onMove}
            title={titleOf(card)}
          />
        ))}
      </ul>
      {more ? (
        <Button variant="ghost" size="xs" loading={more.loading} onClick={() => more.load()}>
          Load more
        </Button>
      ) : null}
      {footer}
    </KanbanColumn>
  );
};

/**
 * A column hidden for being empty, still read: a write refetches only what is observed, so
 * without this its total stays 0, and a card moved in shows nowhere.
 */
const HiddenEmptyColumn = ({ column, params }: Pick<ColumnProps, "column" | "params">) => {
  const { orpc } = useHost();
  useBoardColumn(orpc, params, column, true);
  return null;
};

const Board = ({
  attributes,
  config,
  groupBy,
  Header,
  object,
  objects,
  onConfigChange,
  onOptionsChange,
  options,
  query,
  Toolbar,
}: BoardViewProps & { groupBy: Attribute; options: BoardOptions }) => {
  const host = useHost();
  const hideEmptyId = useId();
  const label = useMemo(
    () => attributes.find((attribute) => attribute.id === object.labelAttributeId) ?? null,
    [attributes, object.labelAttributeId],
  );
  const labelId = label?.id ?? null;
  const fields = useMemo(
    () => cardFieldsOf(config, attributes, groupBy.id, labelId),
    [config, attributes, groupBy.id, labelId],
  );
  const { hiddenGroups } = options;
  const { capped, columns } = useMemo(
    () => boardColumnsOf(groupBy, { hiddenGroups }),
    [groupBy, hiddenGroups],
  );

  const attributeIds = [
    ...new Set([
      ...(label ? [label.id] : []),
      groupBy.id,
      ...fields.map((field) => field.id),
      ...query.sorts.map((sort) => sort.attributeId),
    ]),
  ];
  const idsKey = attributeIds.join(",");
  const params = useMemo<ColumnListParams>(
    () => ({ attributeIds: idsKey.split(","), groupBy, object, query, workspace: host.slug }),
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

  const cached = useMemo(
    () =>
      Object.fromEntries(
        loaded.map((column, index) => [columnKeyOf(column.column), cardsOf(data[index])]),
      ),
    [loaded, data],
  );
  const [announcement, setAnnouncement] = useState("");
  const [addingTo, setAddingTo] = useState<string | null>(null);
  // oxlint-disable-next-line react/hook-use-state -- made once for the board's life: nothing sets it
  const [moveFocus] = useState(createMoveFocus);

  const titleOf = useCallback(
    (card: RecordRow) => recordTitle(object, attributes, card.values, host.fields.format),
    [object, attributes, host.fields.format],
  );
  const labels = useMemo(() => mergedLabels(data), [data]);
  const context = useMemo<FieldValueContext>(
    () => ({
      labelOf: (targetObjectId, recordId) => labels[targetObjectId]?.[recordId] ?? recordId,
      object,
      objects,
    }),
    [labels, object, objects],
  );

  const sortsLoaded = query.sorts.length > 0;
  const move = useMoveCard({
    columns: loaded,
    compare: sortsLoaded ? compareRows(query.sorts) : null,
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
  const canAdd = groupBy.writable.create && label?.writable.create === true;
  const firstKey = shown[0] ? columnKeyOf(shown[0]) : null;
  const fieldChoices = cardFieldChoices(attributes, fields, groupBy.id, label?.id ?? null);

  return (
    <>
      <Header
        add={
          canAdd && firstKey !== null
            ? { onClick: () => setAddingTo(firstKey), pending: addCard.pending }
            : undefined
        }
      />
      <Toolbar>
        <GroupBySelect
          attributes={attributes}
          onPick={(groupById) =>
            onOptionsChange({ ...options, groupBy: groupById, hiddenGroups: [] })
          }
          value={groupBy.id}
        />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
            Fields
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52">
            {fieldChoices.map(({ attribute, checked, disabled }) => (
              <DropdownMenuCheckboxItem
                key={attribute.id}
                checked={checked}
                disabled={disabled}
                onCheckedChange={(next) =>
                  onConfigChange((previous) => ({
                    ...previous,
                    columns: withFieldHidden(previous.columns, attribute.id, !next),
                  }))
                }
              >
                {attribute.label}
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
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
            Columns
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-52">
            {allColumnsOf(groupBy).map((column) => (
              <DropdownMenuCheckboxItem
                key={columnKeyOf(column)}
                checked={!options.hiddenGroups.includes(column.value)}
                onCheckedChange={(checked) =>
                  onOptionsChange(withGroupHidden(options, column.value, !checked))
                }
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
            onCheckedChange={(checked) => onOptionsChange({ ...options, hideEmptyGroups: checked })}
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
      </Toolbar>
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
        onCardMove={({ card, to }) => {
          const column = byKey.get(to);
          return column ? move(card, column) : undefined;
        }}
        cardLabel={titleById}
        columnLabel={columnLabelOf}
      >
        {(cards) => (
          <>
            <div className="min-h-0 flex-1 snap-x overflow-x-auto px-4 pb-4">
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
                      fields={fields}
                      movable={movable}
                      moveFocus={moveFocus}
                      newCard={
                        canAdd && label
                          ? {
                              add: (text) => addCard.add(column, label.id, text),
                              pending: addCard.pending,
                            }
                          : null
                      }
                      onAddingChange={(adding) => setAddingTo(adding ? key : null)}
                      onHide={() => onOptionsChange(withGroupHidden(options, column.value, true))}
                      onMove={moveTo}
                      params={params}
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
  const { attributes, onOptionsChange, options, Original } = props;
  const groupBy =
    options === null
      ? undefined
      : attributes.find((attribute) => attribute.id === options.groupBy && isSelect(attribute));
  if (options === null || !groupBy) {
    return (
      <Original
        notice={
          <MissingGroupBy
            attributes={attributes}
            onPick={(groupById) => onOptionsChange({ ...options, groupBy: groupById })}
          />
        }
      />
    );
  }
  return <Board {...props} groupBy={groupBy} options={options} />;
};
