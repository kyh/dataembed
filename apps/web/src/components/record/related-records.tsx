"use client";

import Link from "next/link";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RelatedRecords as RelatedGroup } from "@repo/contract/record/record-schema";
import { AppIcon } from "@/components/app/app-icon";
import { isAddressableRecordId, recordHref } from "@/lib/attribute-types";
import { formatCount } from "@/lib/format";
import { formatAttributeValue } from "@/lib/format-value";
import { orpc } from "@/orpc/react";

/** Columns shown per related record besides its label. */
const DETAIL_COLUMNS = 3;

const detailAttributes = (attributes: Attribute[], group: RelatedGroup) =>
  attributes
    .filter(
      (attribute) =>
        !attribute.isHidden &&
        !attribute.isSystem &&
        attribute.id !== group.object.labelAttributeId &&
        attribute.id !== group.attribute.id &&
        attribute.type !== "record_reference" &&
        attribute.type !== "json" &&
        attribute.type !== "long_text",
    )
    .slice(0, DETAIL_COLUMNS);

const rowLabel = (row: RecordRow, object: CrmObject, attributes: Attribute[]) => {
  const labelAttribute = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const text = labelAttribute
    ? formatAttributeValue(labelAttribute, row.values[labelAttribute.id])
    : "";
  return text === "" ? `Untitled ${object.labelSingular.toLowerCase()}` : text;
};

const RelatedGroupTable = ({
  attributes,
  group,
}: {
  attributes: Attribute[];
  group: RelatedGroup;
}) => {
  const details = detailAttributes(attributes, group);
  const { object } = group;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-sm">
        <AppIcon name={object.icon} className="size-4 text-muted-foreground" />
        <h3 className="font-semibold">{object.labelPlural}</h3>
        <span className="text-xs text-muted-foreground">
          via {group.attribute.label} · {formatCount(group.total)}
        </span>
        {group.total > group.rows.length ? (
          <Link
            href={`/objects/${object.slug}`}
            className="ms-auto text-xs text-muted-foreground hover:text-foreground hover:underline"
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
                <th key={attribute.id} className="px-3 py-1.5 font-medium">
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
                    <Link href={recordHref(object.slug, row.id)} className="hover:underline">
                      {rowLabel(row, object, attributes)}
                    </Link>
                  ) : (
                    rowLabel(row, object, attributes)
                  )}
                </td>
                {details.map((attribute) => (
                  <td
                    key={attribute.id}
                    className="max-w-48 truncate px-3 py-1.5 text-muted-foreground"
                  >
                    {formatAttributeValue(attribute, row.values[attribute.id])}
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

/** Records on other objects that reference this one, one compact table per reference. */
export const RelatedRecords = ({ object, recordId }: { object: CrmObject; recordId: string }) => {
  const related = useQuery(
    orpc.records.related.queryOptions({ input: { object: object.id, recordId } }),
  );
  const groups = related.data?.related ?? [];
  const schemas = useQueries({
    queries: groups.map((group) =>
      orpc.objects.get.queryOptions({ input: { object: group.object.id } }),
    ),
  });

  if (related.isPending) {
    return <Skeleton className="h-24 w-full" />;
  }
  if (related.isError) {
    return <p className="text-sm text-destructive">{related.error.message}</p>;
  }
  if (groups.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group, index) => (
        <RelatedGroupTable
          key={group.attribute.id}
          group={group}
          attributes={schemas[index]?.data?.attributes ?? []}
        />
      ))}
    </div>
  );
};
