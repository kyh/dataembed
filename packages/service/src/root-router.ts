import { featureRouters } from "./feature-routers";
import { os } from "./orpc";
import { approvalsRouter } from "./routers/approvals-router";

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({ ...featureRouters, approvals: approvalsRouter });
