"use client";

import type { ObjectDiagram } from "@repo/contract/object/structure-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { Icon } from "@repo/ui/components/icon";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow } from "@xyflow/react";
import type { Edge, Node, NodeProps, NodeTypes } from "@xyflow/react";
import { cn } from "cn";
import { KeyRoundIcon, LinkIcon } from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { Flag } from "#/components/settings/flag.tsx";

import type { DiagramTable } from "./schema-graph.ts";
import { diagramOf, HEADER_HEIGHT, layOut, ROW_HEIGHT, TABLE_WIDTH } from "./schema-graph.ts";

import "@xyflow/react/dist/style.css";

type TableNode = Node<{ href: string; table: DiagramTable }, "table">;

const HANDLE_STYLE = { height: 6, minHeight: 0, minWidth: 0, opacity: 0, width: 6 };

const TableBox = ({ data }: NodeProps<TableNode>) => {
  const { href, table } = data;

  return (
    <div
      className={cn(
        "rounded-card border bg-fill-hover text-card-foreground shadow-sm",
        (table.missing || table.hidden) && "opacity-60",
      )}
      style={{ width: TABLE_WIDTH }}
    >
      <Handle
        type="target"
        id="table"
        position={Position.Left}
        style={{ ...HANDLE_STYLE, top: HEADER_HEIGHT / 2 }}
      />
      <div
        className="flex flex-col justify-center gap-0.5 border-b px-3"
        style={{ height: HEADER_HEIGHT }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon name={table.icon} className="size-3.5 shrink-0 text-muted-foreground" />
          <Link
            href={href}
            className="truncate text-sm font-semibold outline-none hover:underline focus-visible:underline"
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            {table.label}
          </Link>
          {table.missing ? <Flag tone="warn">Missing</Flag> : null}
          {table.hidden ? <Flag>Hidden</Flag> : null}
        </div>
        <span className="truncate font-mono text-[11px] text-muted-foreground">{table.table}</span>
      </div>
      {table.fields.length === 0 ? (
        <p className="px-3 text-xs text-muted-foreground" style={{ lineHeight: `${ROW_HEIGHT}px` }}>
          No fields
        </p>
      ) : (
        <ul>
          {table.fields.map((field) => (
            <li
              key={field.id}
              className="relative flex items-center gap-1.5 px-3 text-xs"
              style={{ height: ROW_HEIGHT }}
            >
              {field.isTarget ? (
                <Handle
                  type="target"
                  id={`${field.id}-in`}
                  position={Position.Left}
                  style={HANDLE_STYLE}
                />
              ) : null}
              <span className="flex w-3.5 shrink-0 justify-center text-muted-foreground">
                {field.isKey ? <KeyRoundIcon className="size-3" aria-label="Key" /> : null}
                {!field.isKey && field.isReference ? (
                  <LinkIcon className="size-3" aria-label="Reference" />
                ) : null}
              </span>
              <span className={cn("truncate font-mono", field.isKey && "font-semibold")}>
                {field.column}
              </span>
              <span className="ml-auto shrink-0 truncate pl-2 font-mono text-[11px] text-muted-foreground">
                {field.type}
              </span>
              {field.isReference ? (
                <Handle
                  type="source"
                  id={`${field.id}-out`}
                  position={Position.Right}
                  style={HANDLE_STYLE}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const NODE_TYPES = { table: TableBox } satisfies NodeTypes;

const FIT_VIEW = { maxZoom: 1, padding: 0.1 };

const EDGE_STYLE = { stroke: "var(--muted-foreground)", strokeWidth: 1.25 };

/** Pans and zooms; a click on a box, or its name, opens the object. */
export const SchemaCanvas = ({ diagram }: { diagram: ObjectDiagram }) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const { links, tables } = diagramOf(diagram);
  const positions = layOut(tables, links);

  const nodes = tables.map(
    (table) =>
      ({
        data: { href: objectHref(workspace, table.slug), table },
        id: table.id,
        position: positions.get(table.id) ?? { x: 0, y: 0 },
        type: "table",
      }) satisfies TableNode,
  );

  const edges = links.map(
    (link) =>
      ({
        id: link.id,
        markerEnd: { color: "var(--muted-foreground)", type: MarkerType.ArrowClosed },
        source: link.source,
        sourceHandle: `${link.sourceField}-out`,
        style: EDGE_STYLE,
        target: link.target,
        targetHandle: link.targetField === null ? "table" : `${link.targetField}-in`,
        type: "smoothstep",
      }) satisfies Edge,
  );

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      forceColorMode={resolvedTheme === "dark" ? "dark" : "light"}
      nodesConnectable={false}
      nodesDraggable={false}
      fitView
      fitViewOptions={FIT_VIEW}
      minZoom={0.1}
      proOptions={{ hideAttribution: true }}
      onNodeClick={(_event, node) => {
        router.push(objectHref(workspace, node.data.table.slug));
      }}
    >
      <Background gap={20} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
};
