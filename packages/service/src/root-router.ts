import { approvalRouter } from "./approval/approval-router";
import { featureRouters } from "./feature-routers";
import { os } from "./orpc";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({ ...featureRouters, approvals: approvalRouter });
