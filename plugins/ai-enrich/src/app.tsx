import { definePluginApp } from "@repo/plugin-sdk/app";

import { AiCell } from "./app/ai-cell";
import { AiConfigForm } from "./app/ai-config-form";
import { AI_FIELD_TYPE, validateConfigDraft } from "./config";
import { manifest } from "./manifest";

export default definePluginApp(manifest, {
  fieldTypes: [
    {
      Cell: AiCell,
      ConfigForm: AiConfigForm,
      type: AI_FIELD_TYPE,
      validateConfig: validateConfigDraft,
    },
  ],
});
