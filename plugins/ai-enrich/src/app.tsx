import { definePluginApp } from "@repo/plugin-sdk/app";

import { AiCell } from "./app/ai-cell";
import { AiConfigForm } from "./app/ai-config-form";
import { AiEditor } from "./app/ai-editor";
import { validateConfigDraft } from "./config";
import { manifest } from "./manifest";

export default definePluginApp(manifest, {
  fieldTypes: {
    ai: {
      Cell: AiCell,
      ConfigForm: AiConfigForm,
      Editor: AiEditor,
      grid: { defaultWidth: 220 },
      validateConfig: (config) => validateConfigDraft(config.plugin ?? {}),
    },
  },
  // Offered, not placed: it loads on its first render, out of the record page's bundle (O38).
  panels: {
    evidence: {
      load: async () => {
        const { EvidencePanel } = await import("./app/evidence-panel");
        return EvidencePanel;
      },
    },
  },
});
