"use client";

import { MAX_FILTER_REQUEST_LENGTH } from "@repo/contract/view/view-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { useMutation } from "@tanstack/react-query";
import { SparklesIcon } from "lucide-react";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import type { ViewSaveOutcome } from "./view-edits.ts";

interface AskFilterProps {
  /** Sends what waits in the view's draft first, so the answer isn't overwritten by it. */
  flush: () => Promise<ViewSaveOutcome>;
  objectId: string;
  viewId: string;
}

/**
 * "Describe the rows you want": one model call turns it into the view's filter and sort, for the
 * viewer alone, with Undo. The model reads the object's fields, never its records.
 */
export const AskFilter = ({ flush, objectId, viewId }: AskFilterProps) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayAsk = useMayCall(["views", "askFilter"]);
  const [request, setRequest] = useState("");

  const ask = useMutation(
    orpc.views.askFilter.mutationOptions({
      meta: { errorToast: false },
      onMutate: async () => {
        await flush();
      },
      onSuccess: ({ activityIds }) => {
        setRequest("");
        offerUndo("Filter set from your description, for you", activityIds);
      },
    }),
  );

  if (!mayAsk) {
    return null;
  }

  const submit = () => {
    const text = request.trim();

    if (text === "" || ask.isPending) {
      return;
    }

    ask.mutate({ object: objectId, request: text, view: viewId, workspace });
  };

  return (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-label="Describe the rows you want"
          placeholder="Describe the rows you want"
          value={request}
          maxLength={MAX_FILTER_REQUEST_LENGTH}
          className="h-8"
          onChange={(event) => {
            setRequest(event.target.value);
          }}
        />
        <Button
          type="submit"
          className="h-8"
          variant="secondary"
          loading={ask.isPending}
          disabled={request.trim() === ""}
        >
          <SparklesIcon data-icon="inline-start" />
          Ask AI
        </Button>
      </div>
      {ask.error ? (
        <p className="text-xs text-destructive" role="alert">
          {ask.error.message}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Replaces the filters, and the sort if you ask for an order, for you. AI reads the fields,
          not the records.
        </p>
      )}
    </form>
  );
};
