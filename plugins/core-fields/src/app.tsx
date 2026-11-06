import { definePluginApp } from "@repo/plugin-sdk/app";

import { CORE_FIELD_BINDINGS } from "./app/bindings";
import { manifest } from "./manifest";

export default definePluginApp(manifest, { fieldTypes: CORE_FIELD_BINDINGS });
