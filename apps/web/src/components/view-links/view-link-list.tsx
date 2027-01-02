"use client";

import { formatCount } from "@repo/contract/text";
import type { ViewLink } from "@repo/contract/view-link/view-link-schema";
import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/lib/toast";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { CopyIcon, LinkIcon, LockIcon } from "lucide-react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { TimeAgo } from "#/components/app/time-ago.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { EmptyNote, SettingsTable } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

const LinkStatus = ({ link }: { link: ViewLink }) => {
  switch (link.status) {
    case "active": {
      return (
        <span className="text-xs text-muted-foreground">
          {link.expiresAt === null
            ? "Never expires"
            : `Expires ${formatPinnedDate(link.expiresAt)}`}
        </span>
      );
    }

    case "expired": {
      return <Badge variant="secondary">Expired</Badge>;
    }

    case "revoked": {
      return <Badge variant="secondary">Revoked</Badge>;
    }

    case "dead": {
      return (
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">Closed</Badge>
          <span className="text-xs text-muted-foreground">Its publisher is no longer an admin</span>
        </span>
      );
    }

    default: {
      return link satisfies never;
    }
  }
};

const copyLink = async (link: ViewLink) => {
  await navigator.clipboard.writeText(link.url);
  toast.success("Link copied");
};

const LinkRow = ({ link, onRevoke }: { link: ViewLink; onRevoke: () => void }) => {
  const active = link.status === "active";

  return (
    <tr className={cn("border-b last:border-0", !active && "text-muted-foreground")}>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1.5 font-medium">
            {link.name}
            {link.hasPassword ? (
              <LockIcon className="size-3 shrink-0" aria-label="Needs a password" />
            ) : null}
          </span>
          <span className="text-xs text-muted-foreground">
            {link.viewName} · up to {formatCount(link.rowLimit)} records
            {link.applyFilters ? "" : ", unfiltered"}
          </span>
          <LinkStatus link={link} />
        </div>
      </td>
      <td className="py-3 pr-3 align-top">
        <div className="flex flex-col">
          <TimeAgo value={link.createdAt} className="whitespace-nowrap" />
          {link.createdByName === null ? null : (
            <span className="text-xs text-muted-foreground">by {link.createdByName}</span>
          )}
        </div>
      </td>
      <td className="py-3 text-right align-top whitespace-nowrap">
        {active ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              void copyLink(link);
            }}
          >
            <CopyIcon data-icon="inline-start" />
            Copy<span className="sr-only"> the link to {link.name}</span>
          </Button>
        ) : null}
        {active || link.status === "dead" ? (
          <Button type="button" variant="ghost" size="xs" onClick={onRevoke}>
            Revoke<span className="sr-only"> {link.name}</span>
          </Button>
        ) : null}
      </td>
    </tr>
  );
};

const LINK_COLUMNS = [
  { label: "Link" },
  { label: "Published" },
  { label: "Actions", srOnly: true },
];

/** The workspace's public view links, or one view's: copy one, or revoke it with Undo. */
export const ViewLinkList = ({ view }: { view?: string }) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();

  const read = readStateOf(
    useQuery(orpc.viewLinks.list.queryOptions({ input: { view, workspace } })),
  );

  const revoke = useMutation(orpc.viewLinks.revoke.mutationOptions());

  const confirmRevoke = (link: ViewLink) => {
    alertDialog.open(`Revoke “${link.name}”?`, {
      action: {
        label: "Revoke",
        onClick: async () => {
          const { activityIds } = await revoke.mutateAsync({ viewLinkId: link.id, workspace });

          if (link.status === "dead") {
            toast.success(`“${link.name}” revoked`);
          } else {
            offerUndo(`“${link.name}” revoked`, activityIds);
          }
        },
        variant: "destructive",
      },
      description:
        link.status === "dead"
          ? "It stays closed even if its publisher becomes an admin again."
          : "Anyone opening it from now on sees that it isn't available. Undo opens it again.",
    });
  };

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-24 w-full" />} />;
  }

  const { links } = read.data;

  return links.length === 0 ? (
    <EmptyNote icon={LinkIcon}>
      No public links yet. Publish one from a view&apos;s menu: anyone with it can read the records
      it shows, without an account.
    </EmptyNote>
  ) : (
    <SettingsTable columns={LINK_COLUMNS}>
      {links.map((link) => (
        <LinkRow
          key={link.id}
          link={link}
          onRevoke={() => {
            confirmRevoke(link);
          }}
        />
      ))}
    </SettingsTable>
  );
};
