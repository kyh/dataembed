"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RelatedRecords as RelatedGroup } from "@repo/contract/record/record-schema";
import { isAddressableRecordId, recordHref } from "@repo/contract/record/record-schema";
import { formatCount } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { recordTitle } from "./record-title";

/** Columns shown per related record besides its label. */
const DETAIL_COLUMNS = 3;

/** Values that fit a compact row: no references (their ids) and nothing too long for one line. */
const fitsOneLine = (attribute: Attribute) =>
  attribute.config.reference === undefined &&
  appRegistry.fieldType(attribute.type)?.binding.multiline !== true;

const detailAttributes = (group: RelatedGroup) =>
  group.attributes
    .filter(
      (attribute) =>
        !attribute.isHidden &&
        !attribute.isSystem &&
        attribute.id !== group.object.labelAttributeId &&
        attribute.id !== group.attribute.id &&
        fitsOneLine(attribute),
    )
    .slice(0, DETAIL_COLUMNS);

const RelatedGroupTable = ({ group }: { group: RelatedGroup }) => {
  const workspace = useWorkspaceSlug();
  const details = detailAttributes(group);
  const { attributes, object } = group;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-sm">
        <Icon name={object.icon} className="size-4 text-muted-foreground" />
        <h3 className="font-semibold">{object.labelPlural}</h3>
        <span className="text-xs text-muted-foreground">
          via {group.attribute.label} · {formatCount(group.total)}
        </span>
        {group.total > group.rows.length ? (
          <Link
            href={objectHref(workspace, object.slug)}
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
                    <Link
                      href={recordHref(workspace, object.slug, row.id)}
                      className="hover:underline"
                    >
                      {recordTitle(object, attributes, row.values)}
                    </Link>
                  ) : (
                    recordTitle(object, attributes, row.values)
                  )}
                </td>
                {details.map((attribute) => (
                  <td
                    key={attribute.id}
                    className="max-w-48 truncate px-3 py-1.5 text-muted-foreground"
                  >
                    {formatFieldValue(attribute, row.values[attribute.id])}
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

  // A failed refetch keeps the related records loaded before it; only a first load shows its error.
  if (related.data === undefined) {
    return related.isError ? (
      <p className="text-sm text-destructive">{related.error.message}</p>
    ) : (
      <Skeleton className="h-24 w-full" />
    );
  }
  if (groups.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-6">
      {groups.map((group) => (
        <RelatedGroupTable key={group.attribute.id} group={group} />
      ))}
    </div>
  );
};
