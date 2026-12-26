"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { ObjectDetail } from "@repo/contract/object/object-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { View, ViewCommonConfig } from "@repo/contract/view/view-schema";
import { commonConfigOf } from "@repo/contract/view/view-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { sanitizeDraft, withSavedConfig } from "./view-config.ts";
import type { ViewTypeOf } from "./view-config.ts";
import { createViewEdits } from "./view-edits.ts";

const SAVE_DELAY_MS = 600;

const viewTypeOf: ViewTypeOf = (type) => appRegistry.viewType(type)?.spec;

/**
 * Saves to the viewer's own layer after a pause, on leaving, and on `flush`. A refused save shows
 * as `saveStatus` failed until Retry (`flush`), the next change or `discard`; leaving sends what
 * waits and drops a refusal, best effort. A write to the stored view awaits `flush` (or
 * `requireSaved`, which rejects on a refused draft) in its mutation's `onMutate`, so its pending
 * state covers the save. A save's config goes into the read it came from too, so whatever is read
 * after it differs from it and shows. Mount per view and type (`key`). `config` is sanitized
 * against `fields` on every render, so a field deleted or changed anywhere drops out of it. A
 * visitor to the public demo saves nothing: their changes last while the view stays open.
 */
export const useViewLayer = (view: View, fields: readonly Field[]) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const maySave = useMayCall(["views", "update"]);

  const { mutateAsync: saveView } = useMutation(
    orpc.views.update.mutationOptions({
      onSuccess: ({ view: saved }) => {
        store.stored(saved.config);
        queryClient.setQueriesData<ObjectDetail>(
          { queryKey: orpc.objects.get.key({ type: "query" }) },
          (detail) => withSavedConfig(detail, saved),
        );
      },
    }),
  );

  // oxlint-disable-next-line react/hook-use-state -- made once for the view's life: nothing sets it
  const [store] = useState(() =>
    createViewEdits({
      delayMs: SAVE_DELAY_MS,
      saved: view.config,
      send: async (changes) => {
        if (!maySave) {
          return;
        }

        await saveView({ ...changes, object: view.objectId, view: view.id, workspace });
      },
      type: view.type,
    }),
  );

  const draft = useSelector(store.state, (state) => state.draft);
  const saveStatus = useSelector(store.state, (state) => state.status);
  const config = useMemo(() => sanitizeDraft(draft, fields, viewTypeOf), [fields, draft]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the fields the latest render saw into the save store, for saves that run after it (on a timer, on unmount); goes when the view layer becomes an overlay of pending writes
  useEffect(() => {
    store.prepareWith((next) => sanitizeDraft(next, fields, viewTypeOf));
  }, [fields, store]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the stored view into the save store, which takes a change made elsewhere into the draft; goes when the view layer becomes an overlay of pending writes
  useEffect(() => {
    store.stored(view.config);
  }, [store, view.config]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the save store's timer and the save it holds back: leaving the view (switching tabs, navigating within the app) sends what's pending, which only a cleanup sees
  useEffect(() => store.leave, [store]);

  const update = useCallback(
    (edit: (previous: ViewCommonConfig) => ViewCommonConfig) => {
      store.change((previous) => ({
        ...edit(commonConfigOf(previous)),
        options: previous.options,
      }));
    },
    [store],
  );

  const setOptions = useCallback(
    (optionsType: string, options: JsonObject) => {
      store.change((previous) => ({
        ...previous,
        options: { ...previous.options, [optionsType]: options },
      }));
    },
    [store],
  );

  return {
    config,
    discard: store.discard,
    flush: store.flush,
    requireSaved: store.requireSaved,
    saveStatus,
    setOptions,
    update,
  };
};
