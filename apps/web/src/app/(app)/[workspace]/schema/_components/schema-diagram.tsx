"use client";

import type { ObjectDiagram } from "@repo/contract/object/structure-schema";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { buttonVariants } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { DatabaseIcon, WorkflowIcon } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";

import { PageHeader } from "#/components/app/page-header.tsx";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { EmptyNote } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

const TITLE = "Schema";

const TAB = { icon: "workflow", title: TITLE };
const ICON = <WorkflowIcon />;

const CanvasSkeleton = () => (
  <div className="flex flex-1 flex-wrap content-start gap-6 p-6" aria-hidden>
    <Skeleton className="h-40 w-60" />
    <Skeleton className="h-56 w-60" />
    <Skeleton className="h-32 w-60" />
  </div>
);

const SchemaCanvas = dynamic(
  async () => {
    const { SchemaCanvas: Canvas } = await import("./schema-canvas.tsx");

    return Canvas;
  },
  { loading: () => <CanvasSkeleton />, ssr: false },
);

export const SchemaSkeleton = () => (
  <>
    <PageHeader title={TITLE} icon={ICON} tab={TAB} />
    <CanvasSkeleton />
  </>
);

const ObjectLinks = ({ diagram }: { diagram: ObjectDiagram }) => {
  const workspace = useWorkspaceSlug();

  return (
    <nav aria-label="Objects in the diagram" className="sr-only">
      <ul>
        {diagram.objects.map(({ object }) => (
          <li key={object.id}>
            <Link href={objectHref(workspace, object.slug)}>{object.labelPlural}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
};

const SchemaBody = ({ diagram }: { diagram: ObjectDiagram }) => {
  const workspace = useWorkspaceSlug();

  if (diagram.objects.length === 0) {
    return (
      <div className="p-6">
        <EmptyNote icon={DatabaseIcon}>
          <p>
            No tables to draw yet: connect a database in{" "}
            <Link
              href={settingsHref(workspace, "data-sources")}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              Data sources
            </Link>
            .
          </p>
        </EmptyNote>
      </div>
    );
  }

  return (
    <div className="relative min-h-80 flex-1">
      <ObjectLinks diagram={diagram} />
      <div className="absolute inset-0">
        <SchemaCanvas diagram={diagram} />
      </div>
    </div>
  );
};

/** Every object as a box of its fields and keys, a line for each reference between them. */
export const SchemaDiagram = () => {
  const workspace = useWorkspaceSlug();

  const diagram = readStateOf(
    useQuery(orpc.objects.diagram.queryOptions({ input: { workspace } })),
  );

  return (
    <>
      <PageHeader
        title={TITLE}
        icon={ICON}
        tab={TAB}
        actions={
          <Link
            href={settingsHref(workspace, "objects")}
            className={buttonVariants({ size: "sm", variant: "secondary" })}
          >
            Objects
          </Link>
        }
      />
      {diagram.kind === "ready" ? (
        <SchemaBody diagram={diagram.data} />
      ) : (
        <div className="flex flex-1 flex-col">
          {diagram.kind === "loading" ? (
            <CanvasSkeleton />
          ) : (
            <div className="p-6">
              <ReadFallback read={diagram} />
            </div>
          )}
        </div>
      )}
    </>
  );
};
