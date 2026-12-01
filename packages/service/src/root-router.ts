import { approvalRouter } from "./approval/approval-router.ts";
import { featureRouters } from "./feature-routers.ts";
import { os } from "./orpc.ts";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({ ...featureRouters, approvals: approvalRouter });
