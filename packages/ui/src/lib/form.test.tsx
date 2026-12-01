import "../test/browser.ts";

import assert from "node:assert/strict";

import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { mount, settled } from "../test/client-render.ts";
import { useAppForm } from "./form.ts";

const NoteForm = ({
  onSubmit,
  submitOnModEnter,
}: {
  onSubmit: () => void;
  submitOnModEnter: boolean;
}) => {
  const form = useAppForm({ defaultValues: { note: "" }, onSubmit });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="note">
        {(field) => <field.TextareaField label="Note" submitOnModEnter={submitOnModEnter} />}
      </form.AppField>
    </form>
  );
};

const show = async (t: TestContext, submitOnModEnter: boolean) => {
  const submits: string[] = [];

  const { container, unmount } = await mount(
    <NoteForm
      submitOnModEnter={submitOnModEnter}
      onSubmit={() => {
        submits.push("submit");
      }}
    />,
  );

  document.body.replaceChildren(container);
  t.onTestFinished(unmount);

  const textarea = container.querySelector("textarea");
  assert.ok(textarea instanceof HTMLTextAreaElement, "the textarea");

  const press = async (modifier: boolean) => {
    const mac = /Mac/u.test(navigator.platform);

    await settled(() => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: modifier && !mac,
          key: "Enter",
          metaKey: modifier && mac,
        }),
      );
    });
  };

  return { press, submits };
};

describe("TextareaField", () => {
  test("⌘↵ or Ctrl+↵ submits its form once; Enter alone doesn't", async (t) => {
    const { press, submits } = await show(t, true);
    await press(false);
    assert.deepEqual(submits, []);
    await press(true);
    assert.deepEqual(submits, ["submit"]);
  });

  test("submits nothing on ⌘↵ or Ctrl+↵ unless asked to", async (t) => {
    const { press, submits } = await show(t, false);
    await press(true);
    assert.deepEqual(submits, []);
  });
});
