import { serveAutomationHook } from "@repo/service/automation/automation-hook";

export const POST = async (
  request: Request,
  { params }: RouteContext<"/api/hooks/automations/[id]">,
) => {
  const { id } = await params;

  return serveAutomationHook(request, id);
};

/** A call may start the automation's run before it answers. */
export const maxDuration = 60;
