"use client";

import { useId } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";

import { isListed } from "@repo/contract/object/object-schema";
import { useHost } from "@repo/plugin-sdk/app";
import type { PanelOptionsFormProps } from "@repo/plugin-sdk/contributions/panels";

import type { ObjectsOptions } from "./manifest";
import { withObjectShown } from "./visible-objects";

/**
 * The sidebar's objects as a checklist: those ticked show, the others are left out. A table an
 * admin hid, or one gone from its database, isn't offered: the sidebar never lists it.
 */
export const ObjectsOptionsForm = ({
  onChange,
  options,
}: PanelOptionsFormProps<"shell.sidebar", ObjectsOptions>) => {
  const { orpc, slug } = useHost();
  const id = useId();
  const { objects } = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace: slug } }),
  ).data;
  return (
    <FieldSet>
      <FieldLegend variant="label">Show in sidebar</FieldLegend>
      <div className="flex flex-col gap-2">
        {objects.filter(isListed).map((object) => (
          <Field key={object.id} orientation="horizontal">
            <Checkbox
              id={`${id}-${object.slug}`}
              checked={!options.hidden.includes(object.slug)}
              onCheckedChange={(checked) =>
                onChange({ hidden: withObjectShown(options.hidden, object.slug, checked) })
              }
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
