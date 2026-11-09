// Compile-time only: typecheck compiles this file and nothing runs it. A `@ts-expect-error` whose
// line compiles fails typecheck.
import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { AppBindings } from "@repo/plugin-sdk/app";
import type { LocalIdsOf } from "@repo/plugin-sdk/manifest";

import { CORE_FIELD_BINDINGS } from "./app/bindings";
import type { manifest } from "./manifest";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type DeclaredIds = LocalIdsOf<typeof manifest, "fieldTypes">;

export const declaresEveryCoreType: Same<DeclaredIds, CoreAttributeType> = true;
export const declaresNoOtherType: Same<Exclude<DeclaredIds, CoreAttributeType>, never> = true;

export const missingCoreType: AppBindings<typeof manifest> = {
  // @ts-expect-error -- every core type needs a binding; this map binds only text
  fieldTypes: { text: CORE_FIELD_BINDINGS.text },
};
