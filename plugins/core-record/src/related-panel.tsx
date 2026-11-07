"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { RelatedRecords } from "@repo/contract/record/record-schema";
import { isAddressableRecordId } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { formatCount } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { Link, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import { detailTexts } from "./related-panel-details";

/** Columns shown per related record besides its title, where the section is wide enough. */
const DETAIL_COLUMNS = 3;

const RelatedGroupTable = ({ group }: { group: RelatedRecords }) => {
  const host = useHost();
  const hydrated = useIsHydrated();
  const { attributes, object } = group;
  // Values that fit a compact row: no references (their ids) and nothing too long for one line.
  const details = attributes
    .filter(
      (attribute) =>
        !attribute.isHidden &&
        !attribute.isSystem &&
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
          via {group.attribute.label} · {formatCount(group.total)}
        </span>
        {group.total > group.rows.length ? (
          <Link
            href={objectHref(host.slug, object.slug)}
            className="ms-auto shrink-0 text-xs text-muted-foreground hover:text-foreground hover:underline"
          >
            View all
          </Link>
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">Name</th>
              {details.map((attribute) => (
                <th key={attribute.id} className="hidden px-3 py-1.5 font-medium @lg:table-cell">
                  {attribute.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {group.rows.map((row) => (
              <tr key={row.id} className="hover:bg-muted/30">
                <td className="max-w-56 truncate px-3 py-1.5 font-medium">
                  {object.primaryKey !== null && isAddressableRecordId(row.id) ? (
                    <RecordLink object={object} recordId={row.id} className="hover:underline">
                      {titleOf(row.values)}
                    </RecordLink>
                  ) : (
                    titleOf(row.values)
                  )}
                </td>
                {detailTexts(host.fields.format, details, row.values, hydrated).map(
                  ({ id, text }) => (
                    <td
                      key={id}
                      className="hidden max-w-48 truncate px-3 py-1.5 text-muted-foreground @lg:table-cell"
                    >
                      {text}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

/**
 * Records on other objects that link to this one, one table per linking field. Compact where the
 * section is narrow (the aside: titles only); with a few of their fields where it is wide (a tab).
 */
export const RelatedPanel = ({ context }: PanelProps<"record.aside" | "record.tabs">) => {
  const { object, recordId } = context;
  const { orpc } = useHost();
  const related = useQuery(
    orpc.records.related.queryOptions({ input: { object: object.id, recordId } }),
  );

  // A failed refetch keeps the related records loaded before it; only a first load shows its error.
  if (related.data === undefined) {
    return related.isError ? (
      <p className="text-sm text-destructive">{related.error.message}</p>
    ) : (
      <Skeleton className="h-24 w-full" />
    );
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
