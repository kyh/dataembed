"use client";

import { SquareTerminalIcon } from "lucide-react";

import { sqlHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useMayCall } from "@repo/plugin-sdk/app";

/** The SQL console, for a viewer who may query the workspace's data sources. */
export const QueryLink = () => {
  const { slug } = useHost();
  return useMayCall(["sql", "query"]) ? (
    <NavLink href={sqlHref(slug)}>
      <SquareTerminalIcon />
      SQL console
    </NavLink>
  ) : null;
};
