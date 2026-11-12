import { webSearch } from "eve/tools/web_search";

// The model's own search, with no fallback: a model without one can't search.
export default webSearch({ provider: "native" });
