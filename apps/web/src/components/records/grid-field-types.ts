import type { Field } from "@repo/contract/field/field-schema";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import { iconComponent } from "@repo/ui/components/icon";
import { useMemo } from "react";

import { appRegistry } from "#/plugin-host/registry.ts";

import type { GridFieldTypes, RelatedSchema } from "./grid-fields.ts";
import { gridFieldsOf, groupCellUpdates } from "./grid-fields.ts";

const appGridFieldTypes: GridFieldTypes = {
  codecOf: (field) => appRegistry.fieldType(field.type)?.binding.grid.codec,
  iconOf: (field) => iconComponent(appRegistry.fieldType(field.type)?.declaration.icon),
};

export const useGridFields = (
  fields: readonly Field[],
  dataSourceId: string,
  schemas: readonly RelatedSchema[],
) =>
  useMemo(
    () => gridFieldsOf(appGridFieldTypes, fields, { dataSourceId, schemas }),
    [fields, dataSourceId, schemas],
  );

/** `groupCellUpdates` with the field types the app's registry binds. */
export const groupAppCellUpdates = (
  updates: CellUpdate[],
  fieldsById: ReadonlyMap<string, Field>,
) => groupCellUpdates(appGridFieldTypes, updates, fieldsById);
