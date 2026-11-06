import { definePluginServer } from "@repo/plugin-sdk/server";

import { enrichRecordsAction, runCellsAction, runColumnAction } from "./actions";
import { autoRunOnCreate } from "./auto-run";
import { AI_ATTRIBUTE_TYPE, AI_FIELD_TYPE, parseAiConfig } from "./config";
import { fillJob } from "./fill/job";
import { manifest } from "./manifest";
import { storedAiValueSchema } from "./output";

const AGENT_NOTE = [
  `AI fields (type ${AI_ATTRIBUTE_TYPE}) are filled by the workspace model from a prompt per record; each cell has a status (idle, queued, running, done, failed) and evidence.`,
  `To add one, call attributes_create with type "${AI_ATTRIBUTE_TYPE}" and its config in config.plugin (prompt, outputType, options for a select, grounding, autoRun; plugins_list gives its JSON Schema).`,
  `To compute them use plugins_run_action with pluginId "${manifest.id}": actionId "run-cells" (target: { object, attributeId, recordIds }, where attributeId is the AI attribute's slug) for specific cells, "enrich-records" (target: { object, recordIds }) for all AI attributes of those records, or "run-column" (target: { object, attributeId }; input { onlyEmpty }) for a whole column.`,
  "Larger requests return a run; wait for it with runs_get.",
].join(" ");

export default definePluginServer(manifest, (api) => {
  // A value is the output type's, whoever writes it (the model, or a person editing it).
  api.fieldTypes.bind(AI_FIELD_TYPE, {
    value: (config) => storedAiValueSchema(parseAiConfig(config.plugin)),
  });
  api.actions.register(runCellsAction);
  api.actions.register(runColumnAction);
  api.actions.register(enrichRecordsAction);
  api.jobs.register(fillJob);
  api.events.on("record.created", autoRunOnCreate);
  api.instructions.contribute(() => Promise.resolve(AGENT_NOTE));
});
