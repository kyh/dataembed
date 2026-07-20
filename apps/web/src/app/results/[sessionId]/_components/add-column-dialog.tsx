"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/datagrid/components/ui/dialog";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import { useTRPC } from "@/trpc/react";

type ColumnKind = "criterion" | "enrichment";

type AddColumnDialogProps = {
  sessionId: string;
  onAdded: () => void;
};

export const AddColumnDialog = ({ sessionId, onAdded }: AddColumnDialogProps) => {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [kind, setKind] = React.useState<ColumnKind>("criterion");
  const [label, setLabel] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: trpc.search.getSession.queryKey({ sessionId }),
    });

  // Both add a column to this session, so both refetch exactly that session.
  const addCriterion = useMutation(
    trpc.search.addCriterion.mutationOptions({ onSuccess: invalidate }),
  );
  const addEnrichment = useMutation(
    trpc.search.addEnrichment.mutationOptions({ onSuccess: invalidate }),
  );

  const isPending = addCriterion.isPending || addEnrichment.isPending;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedLabel = label.trim();
    const trimmedDescription = description.trim();
    if (!trimmedLabel || !trimmedDescription) {
      setError("Label and description are required.");
      return;
    }

    try {
      if (kind === "criterion") {
        await addCriterion.mutateAsync({
          sessionId,
          label: trimmedLabel,
          description: trimmedDescription,
        });
      } else {
        await addEnrichment.mutateAsync({
          sessionId,
          label: trimmedLabel,
          description: trimmedDescription,
          format: "text",
        });
      }
      setOpen(false);
      setLabel("");
      setDescription("");
      onAdded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the column.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>Add column</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a column</DialogTitle>
          <DialogDescription>
            Criteria are verified yes/no checks with evidence; enrichments extract data. New columns
            are filled in by re-running the webset.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex gap-2">
            {(["criterion", "enrichment"] as const).map((option) => (
              <Button
                key={option}
                type="button"
                size="sm"
                variant={kind === option ? "default" : "outline"}
                onClick={() => setKind(option)}
              >
                {option === "criterion" ? "Criterion" : "Enrichment"}
              </Button>
            ))}
          </div>
          <div className="space-y-2">
            <Label htmlFor="column-label">Label</Label>
            <Input
              id="column-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={kind === "criterion" ? "HQ in Europe" : "Founded year"}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="column-description">
              {kind === "criterion" ? "Statement to verify" : "What to extract"}
            </Label>
            <Input
              id="column-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={
                kind === "criterion"
                  ? "The company is headquartered in Europe"
                  : "The year the company was founded"
              }
            />
          </div>
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Adding…" : "Add and re-run"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
