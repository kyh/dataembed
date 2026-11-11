import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import { definePluginServer } from "@repo/plugin-sdk/server";

import { manifest } from "./manifest";
import { SERVER_BINDINGS } from "./values";

export default definePluginServer(manifest, (api) => {
  for (const type of CORE_ATTRIBUTE_TYPES) {
    api.fieldTypes.bind(type, SERVER_BINDINGS[type]);
  }
});
