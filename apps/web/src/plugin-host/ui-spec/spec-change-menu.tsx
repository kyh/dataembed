"use client";

import type { UiNodeType } from "@repo/contract/plugin/ui-spec";
import { useHost, useMayCall } from "@repo/plugin-sdk/app";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@repo/ui/components/dropdown-menu";
import { DatabaseIcon, SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { SpecSourceDialog } from "./spec-source-dialog.tsx";
import type { SpecSource } from "./use-spec-data.ts";

const NODE_LABELS = {
  ask: "ask box",
  badge: "badge",
  bars: "bar chart",
  button: "button",
  callout: "note",
  card: "card",
  cohorts: "cohort table",
  distribution: "distribution",
  donut: "donut",
  dumbbell: "dumbbell chart",
  flow: "flow chart",
  funnel: "funnel",
  geoMap: "map",
  grid: "grid",
  heading: "heading",
  heatmap: "heatmap",
  intervals: "range chart",
  keyValues: "list of facts",
  kpi: "number",
  kpis: "row of numbers",
  leaderboard: "leaderboard",
  link: "link",
  periodFilter: "period filter",
  pointMap: "map",
  progress: "progress bar",
  recordFields: "field list",
  recordList: "list",
  recordTable: "table",
  scatter: "scatter chart",
  section: "section",
  segmentedBar: "split bar",
  selectFilter: "filter",
  separator: "line",
  smallMultiples: "set of small charts",
  stack: "group",
  table: "table",
  tabs: "set of tabs",
  tag: "tag",
  text: "text",
  timeSeries: "chart",
  timeline: "timeline",
  treemap: "treemap",
  waterfall: "waterfall",
} as const satisfies Record<UiNodeType, string>;

const isNodeType = (value: string | null): value is UiNodeType =>
  value !== null && Object.hasOwn(NODE_LABELS, value);

interface Target {
  source: { bindings: readonly string[]; label: string } | null;
  name: { own: boolean; text: string } | null;
  path: string;
  type: UiNodeType;
}

const nameAround = (marked: HTMLElement) => {
  const named = marked.closest("[data-spec-name]");
  const text = named instanceof HTMLElement ? (named.dataset.specName ?? null) : null;

  return text === null ? null : { own: named === marked, text };
};

const sourceAround = (marked: HTMLElement) => {
  const reading = marked.closest("[data-spec-bindings]");

  if (!(reading instanceof HTMLElement)) {
    return null;
  }

  const bindings = (reading.dataset.specBindings ?? "").split(" ").filter(Boolean);
  const type = reading.dataset.specType ?? null;
  const name = reading.dataset.specName;
  const label = isNodeType(type) ? NODE_LABELS[type] : "part";

  return bindings.length === 0
    ? null
    : { bindings, label: name === undefined ? `this ${label}` : `“${name}”` };
};

const innermostNodeTargetOf = (element: EventTarget) => {
  const marked = element instanceof Element ? element.closest("[data-spec-path]") : null;

  if (!(marked instanceof HTMLElement)) {
    return null;
  }

  const path = marked.dataset.specPath ?? null;
  const type = marked.dataset.specType ?? null;

  return path !== null && isNodeType(type)
    ? ({ name: nameAround(marked), path, source: sourceAround(marked), type } satisfies Target)
    : null;
};

const isEditable = (element: EventTarget) =>
  element instanceof HTMLElement &&
  (element.isContentEditable || element.closest("input, textarea, select") !== null);

const whichOf = (target: Target) => {
  const label = NODE_LABELS[target.type];

  if (target.name === null) {
    return `the ${label} at ${target.path}`;
  }

  return target.name.own
    ? `the ${label} “${target.name.text}”`
    : `the ${label} in “${target.name.text}”`;
};

const changePrompt = ({ part, pluginName }: SpecSource, target: Target | null) => {
  const where = `In ${part.title} (${pluginName})`;

  return target === null ? `${where}, change ` : `${where}, change ${whichOf(target)}: `;
};

/**
 * Right-click a node of a plugin's spec to change just it, or the whole page or panel: a new
 * copilot thread opens with where it is in the box, for the viewer to finish and send. On a node
 * that reads data, "Where's this from?" shows the reads behind it, which is all a visitor gets.
 */
export const SpecChangeMenu = ({
  children,
  source,
}: {
  children: ReactNode;
  source: SpecSource;
}) => {
  const { askCopilot } = useHost();
  const mayAsk = useMayCall(["threads", "start"]);
  const [target, setTarget] = useState<Target | null>(null);
  const [inspecting, setInspecting] = useState(false);

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger
          onContextMenu={(event) => {
            const pressed = innermostNodeTargetOf(event.target);

            if (isEditable(event.target) || (!mayAsk && (pressed?.source ?? null) === null)) {
              event.preventBaseUIHandler();

              return;
            }

            setTarget(pressed);
          }}
        >
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent>
          <DropdownMenuGroup>
            <DropdownMenuLabel>{source.part.title}</DropdownMenuLabel>
            {!mayAsk || target === null || target.path === "root" ? null : (
              <DropdownMenuItem
                onClick={() => {
                  askCopilot(changePrompt(source, target));
                }}
              >
                <SparklesIcon />
                Change this {NODE_LABELS[target.type]}…
              </DropdownMenuItem>
            )}
            {mayAsk ? (
              <DropdownMenuItem
                onClick={() => {
                  askCopilot(changePrompt(source, null));
                }}
              >
                <SparklesIcon />
                Change this {source.part.kind === "page" ? "page" : "section"}…
              </DropdownMenuItem>
            ) : null}
            {target?.source === null || target?.source === undefined ? null : (
              <DropdownMenuItem
                onClick={() => {
                  setInspecting(true);
                }}
              >
                <DatabaseIcon />
                Where’s this from?
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
      {target?.source === null || target?.source === undefined ? null : (
        <SpecSourceDialog
          bindingKeys={target.source.bindings}
          name={target.source.label}
          open={inspecting}
          onOpenChange={setInspecting}
        />
      )}
    </>
  );
};
