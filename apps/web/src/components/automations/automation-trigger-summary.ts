import type { AutomationTrigger } from "@repo/contract/automation/automation-schema";

/** What wakes an automation, in a few words: "When Companies are created/updated (Industry)". */
export const automationTriggerSummary = (trigger: AutomationTrigger) => {
  switch (trigger.kind) {
    case "records": {
      const fields =
        trigger.fields.length === 0
          ? ""
          : ` (${trigger.fields.map((field) => field.label).join(", ")})`;

      return `When ${trigger.object?.label ?? "a removed object’s records"} are ${trigger.on.join("/")}${fields}`;
    }

    case "schedule": {
      return `Every ${trigger.every}`;
    }

    case "webhook": {
      return "Webhook";
    }

    default: {
      return trigger satisfies never;
    }
  }
};
