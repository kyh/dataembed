import { serveAutomationHook } from "@repo/service/automation/automation-hook";

export const POST = async (
  request: Request,
  { params }: RouteContext<"/api/hooks/automations/[automationId]">,
) => {
  const { automationId } = await params;

  return await serveAutomationHook(request, automationId);
};

/** A call may start the automation's run before it answers. */
export const maxDuration = 60;
