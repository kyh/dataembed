import { randomUUID } from "node:crypto";

import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { liveMine, valuesOf, withEveryone, withMine } from "@repo/contract/layer/layers";
import type { SaveQueryInput, SavedQuery } from "@repo/contract/sql/saved-query-schema";
import {
  MAX_SAVED_QUERIES,
  savedQueriesOf,
  savedQueryPath,
} from "@repo/contract/sql/saved-query-schema";
import { formatCount } from "@repo/contract/text";
import { db } from "@repo/db/drizzle-client";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { badRequest, notFound } from "../crm/errors";
import { requireDataSourceRef } from "../crm/metadata";
import { readLayers, writeLayers } from "../layer/layers";

const TARGET = { kind: "sql" } satisfies LayerTarget;

const NO_SUCH_QUERY = "No such saved query in this workspace.";

const byName = (a: SavedQuery, b: SavedQuery) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export const savedQueriesIn = (layers: Layers) => {
  const everyone = new Map(
    savedQueriesOf(valuesOf(layers.everyone)).map(({ id, query }) => [id, query]),
  );

  const mine = savedQueriesOf(valuesOf(liveMine(layers)));
  const mineIds = new Set(mine.map(({ id }) => id));

  return [
    ...mine.map(
      ({ id, query }) =>
        ({
          ...query,
          id,
          overridesEveryone: everyone.has(id),
          source: "me",
        }) satisfies SavedQuery,
    ),
    ...[...everyone].flatMap(([id, query]) =>
      mineIds.has(id)
        ? []
        : [{ ...query, id, overridesEveryone: false, source: "everyone" } satisfies SavedQuery],
    ),
  ].toSorted(byName);
};

const savedQueryOf = (layers: Layers, id: string) => {
  const query = savedQueriesIn(layers).find((saved) => saved.id === id);

  if (!query) {
    throw notFound(NO_SUCH_QUERY);
  }

  return query;
};

export const listSavedQueries = async (workspace: WorkspaceContext) => ({
  queries: savedQueriesIn(await readLayers(db, workspace, TARGET)),
});

export const requireSavedQuery = async (workspace: WorkspaceContext, id: string) =>
  savedQueryOf(await readLayers(db, workspace, TARGET), id);

const refuseBeyondLimit = (layers: Layers, audience: Audience, id: string) => {
  const held = savedQueriesOf(valuesOf(audience === "me" ? liveMine(layers) : layers.everyone));

  if (held.length >= MAX_SAVED_QUERIES && !held.some((saved) => saved.id === id)) {
    throw badRequest(
      `${audience === "me" ? "You keep" : "Everyone's has"} ${formatCount(MAX_SAVED_QUERIES)} saved queries already: delete one first.`,
    );
  }
};

export const saveQuery = async (
  workspace: WorkspaceContext,
  input: SaveQueryInput,
  audience: Audience,
) => {
  const source = await requireDataSourceRef(db, workspace.organizationId, input.dataSource);
  const id = input.id ?? randomUUID();
  const path = savedQueryPath(id);
  const value = { dataSource: source.id, name: input.name, sql: input.sql };

  const { activityIds, after } = await writeLayers(
    workspace,
    TARGET,
    audience === "me" ? ["me"] : ["everyone", "me"],
    (layers) => {
      if (input.id !== undefined) {
        savedQueryOf(layers, input.id);
      }

      refuseBeyondLimit(layers, audience, id);

      return audience === "me"
        ? { ...layers, me: withMine(layers, { set: { [path]: value } }) }
        : {
            everyone: withEveryone(layers.everyone, { set: { [path]: value } }),
            me: withMine(layers, { reset: [path] }),
          };
    },
  );

  return { activityIds, query: savedQueryOf(after, id) };
};

export const deleteSavedQuery = async (
  workspace: WorkspaceContext,
  id: string,
  audience: Audience,
) => {
  const path = savedQueryPath(id);

  const { activityIds } = await writeLayers(workspace, TARGET, [audience], (layers) => {
    if (audience === "everyone") {
      if (!Object.hasOwn(layers.everyone, path)) {
        throw notFound(NO_SUCH_QUERY);
      }

      return { ...layers, everyone: withEveryone(layers.everyone, { reset: [path] }) };
    }

    if (!Object.hasOwn(liveMine(layers), path)) {
      throw Object.hasOwn(layers.everyone, path)
        ? badRequest(
            "That query is saved for everyone, and you have no version of your own to delete: only an admin deletes everyone's.",
          )
        : notFound(NO_SUCH_QUERY);
    }

    return { ...layers, me: withMine(layers, { reset: [path] }) };
  });

  return { activityIds };
};
