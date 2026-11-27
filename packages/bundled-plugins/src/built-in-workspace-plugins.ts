import fieldnote from "./workspace-plugins/fieldnote.json" with { type: "json" };
import youspot from "./workspace-plugins/youspot.json" with { type: "json" };

/**
 * The workspace plugins every workspace has, written as a person or an agent writes one: the
 * server checks them with the same schema, and a copy made with `plugins.create` is the way to
 * change one.
 */
export const BUILT_IN_WORKSPACE_PLUGINS: readonly unknown[] = [fieldnote, youspot];
