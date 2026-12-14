import { bindingsOf } from "./manifests.ts";
import * as entries from "./server.generated.ts";

export const BUNDLED_SERVERS = bindingsOf(Object.values(entries));
