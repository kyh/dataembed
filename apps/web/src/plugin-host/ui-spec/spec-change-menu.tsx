"use client";

import type { UiNodeType } from "@repo/contract/plugin/ui-spec";
import { useHost } from "@repo/plugin-sdk/app";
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
import { SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import type { SpecSource } from "./use-spec-data.ts";

const NODE_LABELS = {
  aggregateStat: "number",
  ask: "ask box",
  badge: "badge",
  button: "button",
  callout: "note",
  card: "card",
  chart: "chart",
  grid: "grid",
  heading: "heading",
  link: "link",
  progress: "progress bar",
  recordFields: "fields",
  recordList: "list",
  recordTable: "table",
  separator: "line",
  stack: "group",
  stat: "number",
  tabs: "tabs",
  tag: "tag",
  text: "text",
} as const satisfies Record<UiNodeType, string>;

const isNodeType = (value: string | null): value is UiNodeType =>
  value !== null && Object.hasOwn(NODE_LABELS, value);

interface Target {
  path: string;
  type: UiNodeType;
}

const innermostNodeTargetOf = (element: EventTarget) => {
  const marked = element instanceof Element ? element.closest("[data-spec-path]") : null;
  const path = marked instanceof HTMLElement ? (marked.dataset.specPath ?? null) : null;
  const type = marked instanceof HTMLElement ? (marked.dataset.specType ?? null) : null;

  return path !== null && isNodeType(type) ? ({ path, type } satisfies Target) : null;
};

const isEditable = (element: EventTarget) =>
  element instanceof HTMLElement &&
  (element.isContentEditable || element.closest("input, textarea, select") !== null);

const changePrompt = ({ part, pluginId, pluginName }: SpecSource, target: Target | null) => {
  const where = `the ${pluginName} plugin (${pluginId}), its ${part.kind} ${part.id} ("${part.title}")`;

  return target === null
    ? `In ${where}, change `
    : `In ${where}, change the ${NODE_LABELS[target.type]} at ${target.path} of its spec: `;
};

/**
 * Right-click a node of a plugin's spec to change just it, or the whole page or panel: a new
 * copilot thread opens with where it is in the box, for the viewer to finish and send.
 */
export const SpecChangeMenu = ({
  children,
  source,
}: {
  children: ReactNode;
  source: SpecSource;
}) => {
  const { askCopilot } = useHost();
  const [target, setTarget] = useState<Target | null>(null);

  return (
    <ContextMenu>
      <ContextMenuTrigger
        onContextMenu={(event) => {
          if (isEditable(event.target)) {
            event.preventBaseUIHandler();

            return;
          }

          setTarget(innermostNodeTargetOf(event.target));
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{source.part.title}</DropdownMenuLabel>
          {target === null || target.path === "root" ? null : (
            <DropdownMenuItem
              onClick={() => {
                askCopilot(changePrompt(source, target));
              }}
            >
              <SparklesIcon />
              Change this {NODE_LABELS[target.type]}…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              askCopilot(changePrompt(source, null));
            }}
          >
            <SparklesIcon />
            Change this {source.part.kind === "page" ? "page" : "section"}…
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
};
