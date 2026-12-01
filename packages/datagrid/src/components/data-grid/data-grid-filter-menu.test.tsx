import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { FilterCondition, FilterGroup } from "@repo/contract/filter/filter-schema";
import { buttonNamed, settled, settledUntil, typeInto } from "@repo/ui/test/client-render";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import type { FilterField } from "../../lib/filter-utils.ts";
import { DataGridFilterMenu } from "./data-grid-filter-menu.tsx";

const FIELDS: FilterField[] = [{ id: "name", label: "Name", variant: "text" }];

const PAST_PAUSE_MS = 400;

const fresh: FilterCondition = { field: "name", operator: "iLike", value: "" };
const typed = (value: string) => ({ ...fresh, value });

const Controlled = ({
  initial,
  onChange,
}: {
  initial: FilterGroup;
  onChange: (value: FilterGroup) => void;
}) => {
  const [value, setValue] = useState(initial);

  return (
    <DataGridFilterMenu
      fields={FIELDS}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
};

const openMenu = async (t: TestContext) => {
  const changes: FilterGroup[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let mounted = true;

  const unmount = async () => {
    if (mounted) {
      mounted = false;
      await settled(() => {
        root.unmount();
      });
    }
  };

  t.onTestFinished(async () => {
    await unmount();
    container.remove();
  });
  await settled(() => {
    root.render(
      <Controlled
        initial={{ conditions: [fresh], join: "and" }}
        onChange={(next) => {
          changes.push(next);
        }}
      />,
    );
  });
  const trigger = container.querySelector("button");
  assert.ok(trigger instanceof HTMLButtonElement, "the Filter button");

  const toggle = async () => {
    await settled(() => {
      trigger.click();
    });
  };

  await toggle();

  return { changes, toggle, trigger, unmount };
};

const valueInput = () => {
  const input = document.querySelector('input[aria-label="Name filter value"]');
  assert.ok(input instanceof HTMLInputElement, "the row's value input");

  return input;
};

const lastValues = (changes: readonly FilterGroup[]) =>
  changes
    .at(-1)
    ?.conditions.map((condition) => ("value" in condition ? condition.value : condition.sql));

describe("the filter menu", () => {
  test("a SQL condition applies once the schema takes it, and says why it isn't otherwise", async (t) => {
    const { changes, trigger } = await openMenu(t);
    const write = buttonNamed("Write a SQL condition");
    assert.ok(write, "Write a SQL condition");
    await settled(() => {
      write.click();
    });
    assert.match(document.body.textContent ?? "", /Not applied: needs an expression/u);

    const sql = document.querySelector('input[aria-label="SQL condition"]');
    assert.ok(sql instanceof HTMLInputElement, "the SQL input");
    await settled(() => {
      typeInto(sql, "amount > 1; drop");
    });
    assert.match(
      document.body.textContent ?? "",
      /Not applied: A SQL condition is one expression/u,
    );
    assert.equal(trigger.textContent, "Filter");

    await settled(() => {
      typeInto(sql, "amount > 1");
    });
    await settledUntil(() => lastValues(changes)?.at(-1) === "amount > 1");
    assert.equal(trigger.textContent, "Filter1");
  });

  test("a row missing its value says it isn't applied, and isn't counted", async (t) => {
    const { trigger } = await openMenu(t);
    assert.match(document.body.textContent ?? "", /Not applied: needs a value/u);
    assert.equal(trigger.textContent, "Filter");
  });

  test("typing then closing applies the text at once, and it is there on reopening", async (t) => {
    const { changes, toggle, trigger } = await openMenu(t);
    await settled(() => {
      typeInto(valueInput(), "acme");
    });
    assert.deepEqual(changes, [], "typing waits for a pause");
    assert.doesNotMatch(document.body.textContent ?? "", /Not applied/u);
    assert.equal(trigger.textContent, "Filter1", "counted from the first keystroke");

    await settled(() => {
      valueInput().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    });
    assert.deepEqual(changes, [{ conditions: [typed("acme")], join: "and" }]);
    assert.equal(trigger.textContent, "Filter1");

    await toggle();
    assert.equal(valueInput().value, "acme");
  });

  test("typing sends the last text once it pauses", async (t) => {
    const { changes } = await openMenu(t);
    await settled(() => {
      typeInto(valueInput(), "ac");
    });
    await settled(() => {
      typeInto(valueInput(), "acme");
    });
    await settledUntil(() => changes.length > 0);
    assert.deepEqual(changes, [{ conditions: [typed("acme")], join: "and" }]);
  });

  test("typing then adding a row keeps the text, and nothing held is sent after", async (t) => {
    const { changes } = await openMenu(t);
    await settled(() => {
      typeInto(valueInput(), "acme");
    });
    const add = buttonNamed("Add filter");
    assert.ok(add, "Add filter");
    await settled(() => {
      add.click();
    });
    assert.deepEqual(lastValues(changes), ["acme", ""]);
    const sent = changes.length;
    await setTimeout(PAST_PAUSE_MS);
    await settled();
    assert.equal(changes.length, sent);
  });

  test("typing then picking another operator carries the text into it", async (t) => {
    const { changes } = await openMenu(t);
    await settled(() => {
      typeInto(valueInput(), "acme");
    });
    const operator = document.querySelector('[aria-label="Name operator"]');
    assert.ok(operator instanceof HTMLElement, "the operator picker");
    await settled(() => {
      operator.click();
    });

    const is = [...document.querySelectorAll('[role="option"]')].find(
      (option) => option.textContent === "is",
    );

    assert.ok(is instanceof HTMLElement, "the is option");
    await settled(() => {
      is.click();
    });
    assert.deepEqual(changes.at(-1)?.conditions, [{ ...typed("acme"), operator: "eq" }]);
  });

  test("typing then leaving the page sends the text", async (t) => {
    const { changes, unmount } = await openMenu(t);
    await settled(() => {
      typeInto(valueInput(), "acme");
    });
    await unmount();
    assert.deepEqual(lastValues(changes), ["acme"]);
  });
});
