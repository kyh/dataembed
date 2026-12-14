import * as entries from "./app.generated.ts";
import { bindingsOf } from "./manifests.ts";

export const BUNDLED_APPS = bindingsOf(Object.values(entries));

export { CORE_FIELD_BINDINGS } from "@repo/field-types/bindings";
