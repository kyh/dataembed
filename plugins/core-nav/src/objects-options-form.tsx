"use client";

import { isListed } from "@repo/contract/object/object-schema";
import { useObjects } from "@repo/plugin-sdk/app";
import type { PanelOptionsFormProps } from "@repo/plugin-sdk/contributions/panels";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import { useId } from "react";

import type { ObjectsOptions } from "./manifest.ts";
import { withObjectShown } from "./visible-objects.ts";

export const ObjectsOptionsForm = ({
  onChange,
  options,
}: PanelOptionsFormProps<"sidebar", ObjectsOptions>) => {
  const id = useId();
  const objects = useObjects();

  return (
    <FieldSet>
      <FieldLegend variant="label">Show in sidebar</FieldLegend>
      <div className="flex flex-col gap-2">
        {objects.filter(isListed).map((object) => (
          <Field key={object.id} orientation="horizontal">
            <Checkbox
              id={`${id}-${object.slug}`}
              checked={!options.hidden.includes(object.slug)}
              onCheckedChange={(checked) => {
                onChange({ hidden: withObjectShown(options.hidden, object.slug, checked) });
              }}
            />
            <FieldLabel htmlFor={`${id}-${object.slug}`} className="font-normal">
              <Icon name={object.icon} className="size-4 text-muted-foreground" />
              {object.labelPlural}
            </FieldLabel>
          </Field>
        ))}
      </div>
    </FieldSet>
  );
};
