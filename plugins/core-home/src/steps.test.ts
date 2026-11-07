import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mayCall } from "@repo/contract/procedure-access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import type { SetupFacts, Step } from "./steps";
import { memberSteps, SETUP_PROCEDURE, setupSteps } from "./steps";

const SLUG = "acme-k3x9q0";
const DEALS = { labelPlural: "Deals", slug: "deals" };
const NOTHING_SET_UP: SetupFacts = { aiReady: undefined, dataSourceCount: 1, pluginsOn: false };

/** The steps the panel shows a viewer with `role`, as it picks them. */
const stepsOf = (role: MemberRole, facts = NOTHING_SET_UP) =>
  mayCall(SETUP_PROCEDURE, role) ? setupSteps(SLUG, facts) : memberSteps(SLUG, DEALS);

const titles = (steps: readonly Step[]) => steps.map((step) => step.title);

describe("get started steps", () => {
  test("owners and admins get the setup steps, members the ways around", () => {
    const setup = [
      "Connect your database",
      "Turn on plugins",
      "Set up AI",
      "Connect your agent (MCP)",
      "Invite your team",
    ];
    assert.deepEqual(titles(stepsOf("owner")), setup);
    assert.deepEqual(titles(stepsOf("admin")), setup);
    assert.deepEqual(titles(stepsOf("member")), [
      "Explore your records",
      "Use your own agent",
      "See who's here",
    ]);
  });

  test("no step is the copilot's: the side panel's toggle is its way in", () => {
    for (const role of ["owner", "admin", "member"] as const) {
      for (const step of stepsOf(role)) {
        assert.doesNotMatch(`${step.title} ${step.description}`, /copilot/iu, step.title);
      }
    }
  });

  test("links stay in the workspace", () => {
    assert.deepEqual(
      stepsOf("owner").map((step) => step.href),
      [
        `/${SLUG}/settings/data-sources`,
        `/${SLUG}/settings/plugins`,
        `/${SLUG}/settings/ai`,
        `/${SLUG}/settings/ai`,
        `/${SLUG}/settings/members`,
      ],
    );
    assert.deepEqual(
      stepsOf("member").map((step) => step.href),
      [`/${SLUG}/objects/deals`, `/${SLUG}/settings/ai`, `/${SLUG}/settings/members`],
    );
  });

  test("a member's agent needs nothing from an admin: any member connects one by signing in", () => {
    const agent = stepsOf("member").find((step) => step.title === "Use your own agent");
    assert.ok(agent);
    assert.match(agent.description, /sign in/u);
    assert.doesNotMatch(agent.description, /\b(?:admin|key)\b/iu);
  });

  test("setup steps are done once what they ask for is there", () => {
    assert.deepEqual(
      stepsOf("admin").map((step) => step.done),
      [false, false, false, false, false],
    );
    assert.deepEqual(
      stepsOf("admin", { aiReady: true, dataSourceCount: 2, pluginsOn: true }).map(
        (step) => step.done,
      ),
      [true, true, true, false, false],
    );
    assert.equal(stepsOf("admin", { ...NOTHING_SET_UP, aiReady: false })[2]?.done, false);
  });

  test("a workspace without objects has nothing to explore", () => {
    assert.deepEqual(titles(memberSteps(SLUG)), ["Use your own agent", "See who's here"]);
  });
});
