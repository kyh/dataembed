"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { RelatedRecords } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { countLabel } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { Link, ReadFallback, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";
import { readStateOf } from "@repo/plugin-sdk/read-state";

const DETAIL_COLUMNS = 3;

/** The first detail fits a record page's aside and the peek (from 20rem); the others need 32rem. */
const detailCell = (index: number) => (index === 0 ? "@xs:table-cell" : "@lg:table-cell");

const RelatedGroupTable = ({ group }: { group: RelatedRecords }) => {
  const host = useHost();
  const hydrated = useIsHydrated();
  const { attributes, object } = group;
  // Values that fit a compact row: no key or references (ids) and nothing too long for one line.
  const details = attributes
    .filter(
      (attribute) =>
        !attribute.isHidden &&
        !attribute.isPrimaryKey &&
        attribute.id !== object.labelAttributeId &&
        attribute.id !== group.attribute.id &&
        attribute.config.reference === undefined &&
        host.fields.type(attribute.type)?.multiline !== true,
    )
    .slice(0, DETAIL_COLUMNS);
  const titleOf = (values: RelatedRecords["rows"][number]["values"]) =>
    recordTitle(object, attributes, values, host.fields.format);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-sm">
        <Icon name={object.icon} className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="truncate font-semibold">{object.labelPlural}</h3>
        <span className="truncate text-xs text-muted-foreground">
          via {group.attribute.label} · {countLabel(group.total)}
        </span>
        {/* When more records link here than the rows list. An object's page can't be opened
            filtered, so the link names the object, not these records. */}
        {group.total.kind !== "exact" || group.total.count > group.rows.length ? (
          <Link
            href={objectHref(host.slug, object.slug)}
            className="ms-auto shrink-0 text-xs text-muted-foreground hover:text-foreground hover:underline"
          >
            Go to {object.labelPlural}
          </Link>
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">Name</th>
              {details.map((attribute, index) => (
                <th
                  key={attribute.id}
                  className={`hidden px-3 py-1.5 font-medium ${detailCell(index)}`}
                >
                  {attribute.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {group.rows.map((row) => (
              <tr key={row.id} className="hover:bg-muted/30">
                <td className="max-w-56 truncate px-3 py-1.5 font-medium">
                  <RecordLink object={object} recordId={row.id} className="hover:underline">
                    {titleOf(row.values)}
                  </RecordLink>
                </td>
                {details.map((attribute, index) => (
                  <td
                    key={attribute.id}
                    className={`hidden max-w-48 truncate px-3 py-1.5 text-muted-foreground ${detailCell(index)}`}
                  >
                    {host.fields.format(attribute, row.values[attribute.id], { viewer: hydrated })}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export const RelatedPanel = ({ context }: PanelProps<"record.aside" | "record.tabs">) => {
  const { object, recordId } = context;
  const { orpc, slug } = useHost();
  const related = readStateOf(
    useQuery(
      orpc.records.related.queryOptions({
        input: { object: object.id, recordId, workspace: slug },
      }),
    ),
  );
  if (related.kind !== "ready") {
    return <ReadFallback read={related} loading={<Skeleton className="h-24 w-full" />} />;
  }
  const groups = related.data.related;
  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No records link to this {object.labelSingular.toLowerCase()} yet.
      </p>
    );
  }
  return (
    <div className="@container flex flex-col gap-6">
      {groups.map((group) => (
        <RelatedGroupTable key={group.attribute.id} group={group} />
      ))}
    </div>
  );
};
