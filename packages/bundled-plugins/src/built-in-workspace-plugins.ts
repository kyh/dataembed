import query from "./workspace-plugins/query.json" with { type: "json" };
import today from "./workspace-plugins/today.json" with { type: "json" };

/**
 * The workspace plugins every workspace has, written as a person or an agent writes one: the
 * server checks them with the same schema, and a copy made with `plugins.create` is the way to
 * change one.
 */
export const BUILT_IN_WORKSPACE_PLUGINS: readonly unknown[] = [query, today];
