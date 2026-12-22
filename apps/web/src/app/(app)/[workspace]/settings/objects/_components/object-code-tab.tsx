"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { CodeSnippet } from "#/components/app/code-snippet.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import {
  codeTableOf,
  ddlCode,
  drizzleCode,
  kyselyCode,
  prismaCode,
  typescriptCode,
  zodCode,
} from "./object-code.ts";

const LANGUAGES = [
  { generate: typescriptCode, id: "typescript", label: "TypeScript" },
  { generate: zodCode, id: "zod", label: "Zod" },
  { generate: drizzleCode, id: "drizzle", label: "Drizzle" },
  { generate: prismaCode, id: "prisma", label: "Prisma" },
  { generate: kyselyCode, id: "kysely", label: "Kysely" },
  { generate: ddlCode, id: "sql", label: "SQL" },
] as const;

type LanguageId = (typeof LANGUAGES)[number]["id"];

const isLanguage = (value: string): value is LanguageId =>
  LANGUAGES.some((language) => language.id === value);

/** Written in the browser from the fields the page has; a reference's target from objects.list. */
export const ObjectCodeTab = ({
  fields,
  object,
}: {
  fields: readonly Field[];
  object: DataObject;
}) => {
  const workspace = useWorkspaceSlug();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const [language, setLanguage] = useState<LanguageId>("typescript");
  const table = codeTableOf(object, fields, objects.data?.objects ?? [object]);

  return (
    <section aria-labelledby="object-code" className="flex min-w-0 flex-col gap-3">
      <div>
        <h3 id="object-code" className="text-sm font-semibold">
          Code
        </h3>
        <p className="text-xs text-muted-foreground">
          Written from these fields, keyed by column. Column defaults aren’t in it: dataembed knows
          a column has one, not what it is (Prisma marks it dbgenerated, Kysely Generated).
        </p>
      </div>
      <Tabs
        value={language}
        onValueChange={(next: string) => {
          if (isLanguage(next)) {
            setLanguage(next);
          }
        }}
        className="min-w-0"
      >
        <TabsList className="max-w-full justify-start overflow-x-auto">
          {LANGUAGES.map(({ id, label }) => (
            <TabsTrigger key={id} value={id} className="flex-none">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {LANGUAGES.map(({ generate, id, label }) => (
          <TabsContent key={id} value={id} className="min-w-0">
            <CodeSnippet code={generate(table)} label={`Copy the ${label} code`} />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
};
