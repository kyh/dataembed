import { eveCallerOf } from "@repo/service/agent/eve-admission";
import { defineAgent, defineDynamic } from "eve";

// Who the agent acts for, where and on which model come only from the app's token
// (`channels/eve.ts`), never from the conversation. The current caller, not the initiator: a
// model the workspace changes applies from its next message.
export default defineAgent({
  defaultTools: false,
  model: defineDynamic((ctx) => eveCallerOf(ctx.session.auth.current).model),
});
