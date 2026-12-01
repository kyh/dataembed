"use client";

import { savedQueryHref, schemaHref, sqlHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useMayCall } from "@repo/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import { FileCodeIcon, NetworkIcon, SquareTerminalIcon } from "lucide-react";

import { SectionLabel } from "./section-label.tsx";

const SavedQueries = () => {
  const { orpc, slug } = useHost();
  const saved = useQuery(orpc.savedQueries.list.queryOptions({ input: { workspace: slug } })).data;
  const queries = saved?.queries ?? [];

  return queries.length > 0 ? (
    <>
      <SectionLabel>Saved queries</SectionLabel>
      {queries.map((query) => (
        <NavLink key={query.id} href={savedQueryHref(slug, query.id)}>
          <FileCodeIcon />
          <span className="truncate">{query.name}</span>
        </NavLink>
      ))}
    </>
  ) : null;
};

/** The SQL sidebar: the console, the schema diagram, and each saved query, which opens in a tab. */
export const QueryLink = () => {
  const { slug } = useHost();
  const mayQuery = useMayCall(["sql", "query"]);

  return (
    <div className="flex flex-col gap-px">
      {mayQuery ? (
        <NavLink href={sqlHref(slug)}>
          <SquareTerminalIcon />
          SQL console
        </NavLink>
      ) : null}
      <NavLink href={schemaHref(slug)}>
        <NetworkIcon />
        Schema
      </NavLink>
      {mayQuery ? <SavedQueries /> : null}
    </div>
  );
};
