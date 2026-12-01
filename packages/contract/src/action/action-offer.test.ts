import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordWrite, WriteAccess } from "../object/object-schema.ts";
import type { ActionPlace, OfferedAction } from "./action-offer.ts";
import { actionOfferProblem } from "./action-offer.ts";

const REFUSED: WriteAccess = {
  allowed: false,
  message: "The database doesn't let dataembed's user add rows in public.people.",
  reason: "not_permitted",
};

const allowing = (...writes: RecordWrite[]) => {
  const answer = (write: RecordWrite) =>
    (writes.includes(write) ? { allowed: true } : REFUSED) satisfies WriteAccess;

  return { create: answer("create"), delete: answer("delete"), update: answer("update") };
};

const action = (patch: Partial<OfferedAction> = {}) =>
  ({
    requires: [],
    target: "object",
    title: "Act",
    ...patch,
  }) satisfies OfferedAction;

const field = (label: string, update = true) => ({ label, writable: { update } });

const people = (patch: Partial<ActionPlace> = {}) =>
  ({
    object: { labelPlural: "People", writeAccess: allowing("create", "delete", "update") },
    ...patch,
  }) satisfies ActionPlace;

describe("actionOfferProblem", () => {
  test("a workspace action isn't offered on an object", () => {
    assert.equal(
      actionOfferProblem(action({ target: "workspace" }), people()),
      '"Act" runs on the workspace, not on People.',
    );
  });

  test("each capability it requires must be allowed, refused in the words a write is", () => {
    const readOnly = people({ object: { labelPlural: "People", writeAccess: allowing() } });
    assert.equal(
      actionOfferProblem(action({ requires: ["create"] }), readOnly),
      `Records of People can't be created. ${REFUSED.message}`,
    );
    assert.match(
      actionOfferProblem(action({ requires: ["delete"] }), readOnly) ?? "",
      /^Records of People can't be deleted\./u,
    );

    const createOnly = people({
      object: { labelPlural: "People", writeAccess: allowing("create") },
    });

    assert.equal(actionOfferProblem(action({ requires: ["create"] }), createOnly), null);
    assert.match(
      actionOfferProblem(action({ requires: ["create", "update"] }), createOnly) ?? "",
      /^Records of People can't be edited\./u,
    );
    assert.equal(actionOfferProblem(action(), readOnly), null, "requiring nothing");
  });

  test("a field action that requires update needs its column writable", () => {
    const fill = action({ requires: ["update"], target: "field" });
    const id = people({ field: field("ID", false) });
    assert.equal(actionOfferProblem(fill, id), "ID can't be changed, so \"Act\" can't run on it.");
    assert.equal(actionOfferProblem(fill, people({ field: field("Name") })), null);
    assert.equal(actionOfferProblem(action({ target: "field" }), id), null, "requiring nothing");
  });
});
