import { randomUUID } from "node:crypto";

import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { liveMine, valuesOf, withEveryone, withMine } from "@repo/contract/layer/layers";
import type { SavedQuery, SaveQueryInput } from "@repo/contract/saved-query/saved-query-schema";
import {
  MAX_SAVED_QUERIES,
  savedQueriesOf,
  savedQueryPath,
} from "@repo/contract/saved-query/saved-query-schema";
import { formatCount } from "@repo/contract/text";
import { db } from "@repo/db/drizzle-client";

import { badRequest, notFound } from "../errors.ts";
import { readLayers, writeLayers } from "../layer/layers.ts";
import { requireDataSourceRef } from "../object/metadata.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

const TARGET = { kind: "sql" } satisfies LayerTarget;

const NO_SUCH_QUERY = "No such saved query in this workspace.";

const byName = (a: SavedQuery, b: SavedQuery) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

const savedQueriesIn = (layers: Layers) => {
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

const savedQueryOf = (layers: Layers, ref: string) => {
  const queries = savedQueriesIn(layers);
  const named = queries.filter((saved) => saved.id === ref || saved.name === ref);
  const query = named.find((saved) => saved.id === ref) ?? named.at(0);

  if (!query) {
    throw notFound(NO_SUCH_QUERY);
  }

  if (query.id !== ref && named.length > 1) {
    throw badRequest(
      `${formatCount(named.length)} saved queries are named “${ref}”: name the one you mean by its id.`,
    );
  }

  return query;
};

export const listSavedQueries = async (workspace: WorkspaceContext) => ({
  queries: savedQueriesIn(await readLayers(db, workspace, TARGET)),
});

export const requireSavedQuery = async (workspace: WorkspaceContext, ref: string) =>
  savedQueryOf(await readLayers(db, workspace, TARGET), ref);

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
  const source = await requireDataSourceRef(db, workspace.workspaceId, input.dataSource);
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
  ref: string,
  audience: Audience,
) => {
  const { activityIds } = await writeLayers(workspace, TARGET, [audience], (layers) => {
    const path = savedQueryPath(savedQueryOf(layers, ref).id);

    if (audience === "everyone") {
      if (!Object.hasOwn(layers.everyone, path)) {
        throw badRequest("That query is the person's own, not saved for everyone.");
      }

      return { ...layers, everyone: withEveryone(layers.everyone, { reset: [path] }) };
    }

    if (!Object.hasOwn(liveMine(layers), path)) {
      throw badRequest(
        "That query is saved for everyone, and you have no version of your own to delete: only an admin deletes everyone's.",
      );
    }

    return { ...layers, me: withMine(layers, { reset: [path] }) };
  });

  return { activityIds };
};
