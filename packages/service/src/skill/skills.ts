import type { Scope } from "@repo/contract/access";
import { RELATIVE_DATE_HELP } from "@repo/contract/filter/filter-schema";
import { MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";

/** A procedure an agent loads when its task needs it: the copilot through eve, outside agents over MCP. */
export interface Skill {
  readonly description: string;
  readonly body: string;
  readonly name: string;
  /** The least scope whose tools the skill's steps call. */
  readonly scope: Scope;
  /** Needs the copilot's own web tools, which no MCP client reaches through dataembed. */
  readonly copilotOnly: boolean;
}

const lines = (...parts: readonly string[]) => parts.join("\n");

const importingRecords: Skill = {
  body: lines(
    "# Importing records",
    "",
    `1. Read the object with objects_get: its fields' slugs and types, and its key (keyColumns). Map every column of the file to a field slug, and say which columns have no field.`,
    "2. Pick match: the field or fields that say a row is a record already there (an email, an external id). Without one, every row is a new record.",
    "3. Pick onConflict for a matching row: skip it, update it, or fail the batch. Updating is the one an import can put back.",
    `4. Send records_import with dryRun: true for each batch of up to ${MAX_IMPORT_ROWS} rows. It writes nothing and answers what it would insert, update and fail, with each failing row and why.`,
    "5. Show the person those counts and the failures, fix what is yours to fix (a date format, a select option spelled differently), and ask about the rest.",
    "6. Run each batch again without dryRun, in order. A failing row refuses its batch whole, so nothing is half written.",
    "",
    "Undo: each batch answers activityIds. activity_undo with them puts back what it updated; the records it added stay, and only records_delete takes those out, which waits for approval.",
    "For more rows than fit a conversation, use a file in the copilot's sandbox and send it batch by batch; never paste the same batch twice.",
  ),
  copilotOnly: false,
  description:
    "Import rows from a CSV, a spreadsheet or pasted data into an object: map columns to fields, dry-run each batch, then write. Use when someone asks to import, upload or bulk-add records.",
  name: "importing-records",
  scope: "write",
};

const changingSchema: Skill = {
  body: lines(
    "# Changing a table's schema",
    "",
    "A schema change runs DDL on the customer's own database. Nothing undoes it, so it always waits for an owner's or admin's approval when an agent asks for it.",
    "",
    "1. Read the object with objects_get and its table with objects_structure: columns, indexes, constraints, foreign keys.",
    "2. Choose the tool: schema_change adds columns or creates a table; schema_alter drops, renames or retypes columns, changes defaults and nullability, and adds or drops indexes and constraints; table_copies_create copies tables to another data source.",
    "3. Preview with the same input: schema_preview for schema_change, schema_preview_alter for schema_alter, table_copies_plan for a copy. Each shows the SQL it would run, or why it would be refused now (the data source doesn't allow schema changes).",
    "4. Show the person that SQL and say what it does to rows already there: a retype that can fail on existing values, a NOT NULL column with no default, a drop that loses data.",
    "5. Call the change once. It answers that it is waiting for approval and names the approval: tell the person, and don't call it again or reach the same end another way.",
    "6. approvals_get says whether it ran. Once it has, the data source is read again: new columns are fields of their type, a new table an object with its default view.",
    "",
    "A failure saying its SQL ran means the change stands: don't repeat it. data_sources_sync reads the source again if a field is missing.",
  ),
  copilotOnly: false,
  description:
    "Add, change or drop columns, tables, indexes or constraints in a connected database: inspect, preview the SQL, then ask for approval. Use when someone asks to change a table's structure or copy tables.",
  name: "changing-schema",
  scope: "admin",
};

const buildingPlugins: Skill = {
  body: lines(
    "# Building a workspace plugin",
    "",
    "A workspace plugin adds sections to pages: home (the home page), sidebar, and on a record page record.side or record.tabs (with when: { objects } naming the objects it shows on).",
    "",
    "1. Read plugins_manifest_schema first: the manifest's identity, panels and bodies, and an example spec for every node of the catalog (cards, tabs, tables, a record's fields, charts, stats, progress, tags, callouts…). Compose from those nodes, starting from their examples.",
    "2. Read what the panel will show with the read tools it will bind to (records_list, objects_get, records_aggregate for a chart or a total), so its bindings name real fields.",
    '3. Prefer a spec body: nodes of the app\'s catalog showing data its bindings read through read tools, a node showing one with { $data: key, path }, a record panel\'s input naming its record with { $context: "recordId" } or "object". Use a frame body (your own HTML with inline scripts calling its declared procedures through window.dataembed, styled with the de- classes its schema lists) only for what the catalog can\'t draw.',
    "4. Place it with default.order, then call plugins_create.",
    "5. A manifest that can't work is refused with each problem and where it is (panels[0].body.spec.data.deals.procedure): fix those and call again.",
    "6. To change it, plugins_get, then plugins_update with the whole manifest again.",
    "",
    "It is the person's own (Just me) until plugins_save_for_everyone, which only an owner or admin calls, and only when asked to. plugins_get lists what of a stored plugin no longer works, after the tables under it change.",
  ),
  copilotOnly: false,
  description:
    "Build or change a workspace plugin: a section on the home page, the sidebar or a record page that shows records, charts or totals. Use when someone asks for a dashboard, a panel, a widget or a custom view on a page.",
  name: "building-plugins",
  scope: "write",
};

const pipelineReview: Skill = {
  body: lines(
    "# Reviewing a pipeline",
    "",
    "1. Find the pipeline with workspaces_describe: the object of deals or opportunities, its stage field (a select, whose options are the stages in order), its amount and owner fields, and its date fields.",
    "2. Size each stage with records_aggregate: groupBy the stage, count and sum the amount. Group by a close date's month for the forecast.",
    `3. Find what is stuck with records_list: open stages whose last change or next step is older than the person's cutoff (ask, or take 30 days). ${RELATIVE_DATE_HELP}`,
    "4. For a stuck deal worth reading, activity_list on it shows what changed last and who changed it; records_related shows its people and company.",
    "5. Report a compact table: stage, count, amount, and the stuck deals linked by their url, with what makes each stuck. Say when a total is an estimate or at_least.",
    "",
    "Change nothing unless asked. When asked, records_update moves a stage or an owner and activity_add_note records why, both on the deal; say what changed and that it can be undone.",
  ),
  copilotOnly: false,
  description:
    "Review a sales pipeline: deals by stage with counts and amounts, the forecast by month, and the deals that are stuck. Use when someone asks how the pipeline, the quarter or the deals look.",
  name: "pipeline-review",
  scope: "read",
};

const dedupeRecords: Skill = {
  body: lines(
    "# Finding and merging duplicate records",
    "",
    "1. Pick what makes two records the same with the person: an email, a domain, a name and company. workspaces_describe names the fields.",
    "2. Find the groups with sql_query on the object's table: GROUP BY the normalized value (lower(trim(email))) HAVING count(*) > 1. Report how many groups and records, and show a few.",
    "3. For each group, choose the record to keep: the most complete, or the oldest. Read each whole with records_get.",
    "4. Merge into the kept record with records_update: copy over values only the duplicate holds. Never write back a shortened value.",
    "5. Repoint what points at a duplicate: records_related lists the records on other objects whose field names it, the first 20 per field with each group's total; past 20, records_list on that object filtered by that field equal to the duplicate's id pages through the rest. records_update sets each one's field to the kept record's id.",
    "6. Delete the duplicates with records_delete. Nothing undoes a delete, so it waits for an owner's or admin's approval: say so, and name the approval.",
    "",
    "Before a change to many records, say what will change and how many. Steps 4 and 5 can be undone with activity_undo; step 6 can't.",
  ),
  copilotOnly: false,
  description:
    "Find duplicate records (people, companies, any object) and merge them: group by a matching field, keep one, move values and references over, then delete the rest. Use when someone asks to dedupe or clean up records.",
  name: "dedupe-records",
  scope: "write",
};

const enrichRecords: Skill = {
  body: lines(
    "# Enriching records from the web",
    "",
    "1. Pick the records and the empty fields to fill with records_list (filter on the fields that are empty) and objects_get (each field's type and select options).",
    "2. For more than about 20 records, use fan_out, a part per batch of records; otherwise work through them yourself.",
    "3. For each record, web_search for the company or person, then web_fetch their own site or a profile to confirm. Take a value only from a page that names this record, never a guess.",
    "4. Write with records_update. Keep the source's URL beside what you write when the object has a field for it, or record it with activity_add_note on the record.",
    "5. Report what you filled, from where, and what you couldn't find. Each write can be undone with activity_undo.",
    "",
    "For a column across many records, an AI fill (actions_list lists it on the object) runs unattended as a job: actions_run starts it and jobs_get follows it.",
  ),
  copilotOnly: true,
  description:
    "Fill empty fields of records (a company's industry, size, site; a person's title) from the web, with the source kept. Use when someone asks to enrich, research or complete records.",
  name: "enrich-records",
  scope: "write",
};

export const SKILLS: readonly Skill[] = [
  importingRecords,
  changingSchema,
  buildingPlugins,
  pipelineReview,
  dedupeRecords,
  enrichRecords,
];

/** A skill as its SKILL.md: the frontmatter every Agent Skills client reads, then its body. */
export const skillMarkdownOf = (skill: Skill) =>
  `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body}\n`;

/** A skill as the copilot's eve agent declares it: deferred, since the guide already names it. */
export const eveSkillOf = (name: string) => {
  const skill = SKILLS.find((held) => held.name === name);

  if (skill === undefined) {
    throw new Error(`No skill named ${name}`);
  }

  return { content: skill.body, deferred: true, description: skill.description };
};
