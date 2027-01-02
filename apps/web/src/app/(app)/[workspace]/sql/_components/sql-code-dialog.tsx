"use client";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Tabs, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { toast } from "@repo/ui/lib/toast";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import type { CodeTarget } from "./sql-to-code.ts";
import { CODE_TARGETS, codeOf } from "./sql-to-code.ts";

const LABELS: Record<CodeTarget, string> = {
  drizzle: "Drizzle",
  kysely: "Kysely",
  pg: "node-postgres",
};

const noteOf = (target: CodeTarget, builder: boolean) => {
  switch (target) {
    case "pg": {
      return "A parameterized query: the values it compares to are bound, never written into the SQL.";
    }

    case "drizzle": {
      return "Drizzle's sql template, its values bound. Its query builder needs your schema's table objects, which the console can't know.";
    }

    case "kysely": {
      return builder
        ? "Kysely's query builder, for this simple SELECT."
        : "Kysely's sql template, its values bound: the builder takes only a SELECT of columns from one table with ANDed comparisons, an ORDER BY, LIMIT and OFFSET.";
    }

    default: {
      const exhaustive: never = target;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** The statement as TypeScript for node-postgres, Drizzle or Kysely, to copy. */
export const SqlCodeDialog = ({
  onOpenChange,
  sql,
}: {
  onOpenChange: (open: boolean) => void;
  sql: string;
}) => {
  const [target, setTarget] = useState<CodeTarget>("pg");
  const { builder, code } = codeOf(sql, target);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success("Copied");
    } catch {
      toast.error("Couldn’t copy: select the code and copy it.");
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Query as code</DialogTitle>
          <DialogDescription>{noteOf(target, builder)}</DialogDescription>
        </DialogHeader>
        <Tabs
          value={target}
          onValueChange={(value: CodeTarget) => {
            setTarget(value);
          }}
        >
          <TabsList>
            {CODE_TARGETS.map((each) => (
              <TabsTrigger key={each} value={each}>
                {LABELS[each]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <pre
          aria-label="Code"
          className="max-h-80 overflow-auto rounded-md bg-fill-hover p-3 font-mono text-xs"
        >
          {code}
        </pre>
        <div className="flex justify-end">
          <Button
            variant="secondary"
            onClick={() => {
              void copy();
            }}
          >
            <CopyIcon data-icon="inline-start" />
            Copy
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
