import { definePluginServer } from "@repo/plugin-sdk/server";

import { enrichRecordsAction, runCellsAction, runColumnAction } from "./actions";
import { autoRunOnCreate } from "./auto-run";
import { AI_FIELD_TYPE, aiConfigSchema } from "./config";
import { fillJob } from "./fill/job";
import { manifest } from "./manifest";

const COPILOT_NOTE = [
  `AI attributes (type ${manifest.id}/${AI_FIELD_TYPE}) are filled by the workspace model from a prompt per record; each cell has a status (idle, queued, running, done, failed) and evidence.`,
  `To compute them use run_action with plugin "${manifest.id}": "run-cells" (target: { object, attribute, recordIds }, where attribute is the AI attribute's slug) for specific cells, "enrich-records" (target: { object, recordIds }) for all AI attributes of those records, or "run-column" (target: { object, attribute }; input { onlyEmpty }) for a whole column.`,
  "Larger requests return a run; check it with get_run.",
].join(" ");

export default definePluginServer(manifest, (api) => {
  api.fieldTypes.register({
    cellAction: runCellsAction.id,
    config: aiConfigSchema,
    description:
      "A value the workspace model computes per record from your prompt, optionally reading the record's website.",
    filterVariant: "text",
    icon: "sparkles",
    label: "AI",
    type: AI_FIELD_TYPE,
  });

  api.actions.register(runCellsAction);
  api.actions.register(runColumnAction);
  api.actions.register(enrichRecordsAction);
  api.jobs.register(fillJob);
  api.events.on("record.created", autoRunOnCreate);
  api.instructions.contribute(() => Promise.resolve(COPILOT_NOTE));
});
