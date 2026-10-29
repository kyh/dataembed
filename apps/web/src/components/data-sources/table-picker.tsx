"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronRightIcon,
  KeyRoundIcon,
  LinkIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { IntrospectedTable } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { pluralize, pluralNoun } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { AppIcon } from "@/components/app/app-icon";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { typeIconOf, typeLabelOf } from "@/lib/attribute-types";
import { formatCount } from "@/lib/format";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { refreshDataSources } from "./refresh-data-sources";

const KIND_LABELS: Record<IntrospectedTable["kind"], string> = {
  foreign_table: "Foreign table",
  materialized_view: "Materialized view",
  partitioned_table: "Partitioned table",
  table: "Table",
  view: "View",
};

const tableKey = (table: Pick<IntrospectedTable, "name" | "schema">) =>
  `${table.schema}.${table.name}`;

const ColumnsPreview = ({ table }: { table: IntrospectedTable }) => (
  <div className="overflow-x-auto border-t bg-muted/20 px-4 py-2">
    <table className="w-full text-xs">
      <thead className="text-left text-muted-foreground">
        <tr>
          <th className="py-1 pr-4 font-medium">Column</th>
          <th className="py-1 pr-4 font-medium">Postgres type</th>
          <th className="py-1 pr-4 font-medium">Becomes</th>
        </tr>
      </thead>
      <tbody>
        {table.columns.map((column) => (
          <tr key={column.name}>
            <td className="py-1 pr-4 font-mono">
              <span className="flex items-center gap-1.5">
                {column.name}
                {column.isPrimaryKey ? (
                  <KeyRoundIcon className="size-3 text-amber-500" aria-label="Primary key" />
                ) : null}
                {column.references ? (
                  <span
                    className="flex items-center gap-0.5 text-muted-foreground"
                    title="Foreign key"
                  >
                    <LinkIcon className="size-3" />
                    {column.references.table}
                  </span>
                ) : null}
              </span>
            </td>
            <td className="py-1 pr-4 font-mono text-muted-foreground">
              {column.pgType}
              {column.isArray ? "[]" : ""}
            </td>
            <td className="py-1 pr-4">
              <span className="flex items-center gap-1.5">
                <AppIcon
                  name={typeIconOf(column.attributeType)}
                  className="size-3 text-muted-foreground"
                />
                {typeLabelOf(column.attributeType)}
                {column.isGenerated ? (
                  <span className="text-muted-foreground">(read-only)</span>
                ) : null}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const TableRow = ({
  expanded,
  imported,
  onToggleExpanded,
  onToggleSelected,
  selected,
  table,
  workspace,
}: {
  expanded: boolean;
  imported: CrmObject | null;
  onToggleExpanded: () => void;
  onToggleSelected: (selected: boolean) => void;
  selected: boolean;
  table: IntrospectedTable;
  /** The slug of the workspace the page is in. */
  workspace: string;
}) => (
  <li>
    <div className="flex items-center gap-3 px-4 py-2">
      <Checkbox
        aria-label={`Import ${table.name}`}
        checked={imported !== null || selected}
        disabled={imported !== null || !table.privileges.select}
        onCheckedChange={(checked) => onToggleSelected(checked)}
      />
      <button
        type="button"
        onClick={onToggleExpanded}
        aria-expanded={expanded}
        className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:underline"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-90",
          )}
        />
        <span className="truncate font-mono text-sm">{table.name}</span>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          {KIND_LABELS[table.kind]}
        </span>
      </button>
      <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground tabular-nums sm:block">
        {table.approxRows === null ? "—" : `~${formatCount(table.approxRows)} rows`}
      </span>
      <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">
        {formatCount(table.columns.length)} {pluralNoun(table.columns.length, "column")}
      </span>
      <span className="flex w-28 shrink-0 justify-end">
        {imported ? (
          <Link
            href={objectHref(workspace, imported.slug)}
            className="text-xs font-medium hover:underline"
          >
            Imported →
          </Link>
        ) : null}
        {!imported && table.primaryKey === null ? (
          <span
            className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"
            title="Without a primary key, records can't be opened or edited."
          >
            <TriangleAlertIcon className="size-3" />
            No key
          </span>
        ) : null}
      </span>
    </div>
    {expanded ? <ColumnsPreview table={table} /> : null}
  </li>
);

/**
 * Browses a connected database's tables (introspection) and imports the chosen ones as objects.
 * Imported tables are marked and link to their records.
 */
export const TablePicker = ({
  dataSourceId,
  objects,
}: {
  dataSourceId: string;
  objects: CrmObject[];
}) => {
  const queryClient = useQueryClient();
  const workspace = useWorkspaceSlug();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [created, setCreated] = useState<CrmObject[]>([]);
  const tables = useQuery({
    ...orpc.dataSources.introspect.queryOptions({ input: { dataSource: dataSourceId } }),
    retry: false,
    staleTime: 60_000,
  });
  const objectsById = useMemo(
    () => new Map(objects.map((object) => [object.id, object])),
    [objects],
  );

  const importTables = useMutation(
    orpc.dataSources.importTables.mutationOptions({
      onError: showError,
      onSuccess: async ({ objects: imported }) => {
        setCreated(imported);
        setSelected(new Set());
        toast.success(`Imported ${pluralize(imported.length, "table")}`);
        await refreshDataSources(queryClient);
      },
    }),
  );

  const bySchema = useMemo(() => {
    const groups = new Map<string, IntrospectedTable[]>();
    for (const table of tables.data?.tables ?? []) {
      const group = groups.get(table.schema);
      if (group) {
        group.push(table);
      } else {
        groups.set(table.schema, [table]);
      }
    }
    return [...groups.entries()];
  }, [tables.data]);

  const toggle = (key: string, on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });

  const submit = () =>
    importTables.mutate({
      dataSource: dataSourceId,
      tables: (tables.data?.tables ?? [])
        .filter((table) => selected.has(tableKey(table)))
        .map((table) => ({ schema: table.schema, table: table.name })),
    });

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Tables</h3>
          <p className="text-xs text-muted-foreground">
            Pick tables to work on as objects. Columns become fields; foreign keys become links.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await tables.refetch();
            }}
            loading={tables.isFetching}
            aria-label="Refresh tables"
          >
            <RefreshCwIcon />
          </Button>
          <Button
            size="sm"
            disabled={selected.size === 0}
            loading={importTables.isPending}
            onClick={submit}
          >
            Import {selected.size > 0 ? selected.size : ""} {pluralNoun(selected.size, "table")}
          </Button>
        </div>
      </div>
      {created.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          <span>Imported:</span>
          {created.map((object) => (
            <Link
              key={object.id}
              href={objectHref(workspace, object.slug)}
              className="flex items-center gap-1 font-medium hover:underline"
            >
              <AppIcon name={object.icon} className="size-3.5" />
              {object.labelPlural}
            </Link>
          ))}
        </div>
      ) : null}
      {tables.isPending ? <Skeleton className="h-40" /> : null}
      {tables.isError ? <p className="text-sm text-destructive">{tables.error.message}</p> : null}
      {tables.data && tables.data.tables.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No tables this user can read in the listed schemas.
        </p>
      ) : null}
      {bySchema.map(([schema, schemaTables]) => (
        <div key={schema} className="overflow-hidden rounded-lg border">
          <div className="border-b bg-muted/40 px-4 py-1.5 font-mono text-xs text-muted-foreground">
            {schema}
          </div>
          <ul className="divide-y">
            {schemaTables.map((table) => {
              const key = tableKey(table);
              return (
                <TableRow
                  key={key}
                  table={table}
                  imported={
                    table.importedObjectId
                      ? (objectsById.get(table.importedObjectId) ?? null)
                      : null
                  }
                  selected={selected.has(key)}
                  expanded={expanded === key}
                  onToggleSelected={(on) => toggle(key, on)}
                  onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
                  workspace={workspace}
                />
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
};
