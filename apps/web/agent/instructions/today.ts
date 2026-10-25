import { defineDynamic, defineInstructions } from "eve/instructions";

/**
 * Today's date, so the copilot can turn "last week" or "since March" into the explicit
 * `isBetween` dates its filters need. It is the UTC date the agent tools do date math in
 * (`isRelativeToToday` counts from it too). Resolved per turn; the text only changes once a day,
 * so the system prompt stays cacheable within a day.
 */
export default defineDynamic({
  events: {
    "turn.started": () =>
      defineInstructions({
        content: `Today is ${new Date().toISOString().slice(0, 10)} (UTC); filter dates are UTC calendar days.`,
      }),
  },
});
