import { buttonNamed, mount, settled, settledUntil, typeInto } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { TestContext } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { toast } from "@repo/ui/components/sonner";
import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";

import { createQueryClient } from "@/orpc/query-client";

import { attemptOnLoad } from "./sign-in-attempt";

/** Each test sets how the server answers. */
let respond: () => Promise<Response> = () => Promise.reject(new Error("No answer set"));
// better-auth's client keeps the `fetch` there was when it was made: one stub, set before the forms
// load, serves every test.
mock.method(globalThis, "fetch", () => respond());
const { AuthForm, RequestPasswordResetForm } = await import("./auth-form");

const formHtml = (type: "login" | "register", passwordResetEnabled = true) =>
  renderToStaticMarkup(
    <AuthForm
      type={type}
      githubEnabled
      passwordResetEnabled={passwordResetEnabled}
      nextPath="/workspaces"
    />,
  );

/** Each input of the form, as `[name, autocomplete, required]`. */
const inputsOf = (type: "login" | "register") => {
  const host = document.createElement("div");
  host.innerHTML = formHtml(type);
  return [...host.querySelectorAll("input")].map((input) => [
    input.name,
    input.autocomplete,
    input.required,
  ]);
};

/** The waitlist form inside a notice joins through oRPC, so it needs the app's query client. */
const withQueries = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);

describe("AuthForm", () => {
  test("the sign-up form says what creating an account agrees to, and links both pages", () => {
    const html = formHtml("register");
    assert.match(html, /By creating an account you agree to the/u);
    assert.match(html, /href="\/terms"[^>]*>Terms of Use</u);
    assert.match(html, /href="\/privacy"[^>]*>Privacy Policy</u);
  });

  test("the sign-up form asks for no checkbox, and signing in says nothing of it", () => {
    assert.doesNotMatch(formHtml("register"), /type="checkbox"/u);
    assert.doesNotMatch(formHtml("login"), /By creating an account/u);
  });

  test("signing in offers a password reset while the deployment sends email; signing up doesn't", () => {
    assert.match(formHtml("login"), /href="\/auth\/password-reset"[^>]*>Forgot password\?</u);
    assert.doesNotMatch(formHtml("login", false), /Forgot password/u);
    assert.doesNotMatch(formHtml("register"), /Forgot password/u);
  });

  test("each input tells a password manager what it holds, and is required", () => {
    assert.deepEqual(inputsOf("register"), [
      ["email", "email", true],
      ["password", "new-password", true],
    ]);
    assert.deepEqual(inputsOf("login"), [
      ["email", "email", true],
      ["password", "current-password", true],
    ]);
  });

  test("an input left invalid shows its error, which takes the password hint's place", async (t) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    t.after(() => settled(() => root.unmount()));
    await settled(() =>
      root.render(
        <AuthForm
          type="register"
          githubEnabled={false}
          passwordResetEnabled
          nextPath="/workspaces"
        />,
      ),
    );
    const email = container.querySelector('input[name="email"]');
    const password = container.querySelector('input[name="password"]');
    assert.ok(email instanceof HTMLInputElement && password instanceof HTMLInputElement);
    /** The text of what `input` is described by: what a screen reader reads on focusing it. */
    const describing = (input: HTMLInputElement) => {
      const describedBy = input.getAttribute("aria-describedby");
      return describedBy === null
        ? null
        : (container.querySelector(`[id="${describedBy}"]`)?.textContent ?? null);
    };
    assert.match(describing(password) ?? "", /At least/u);
    assert.equal(describing(email), null);

    await settled(() => {
      typeInto(email, "not an email");
      email.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    assert.equal(email.getAttribute("aria-invalid"), "true");
    assert.match(describing(email) ?? "", /Invalid email address/u);

    await settled(() => {
      typeInto(password, "short");
      password.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    assert.match(describing(password) ?? "", /Password must be at least/u);
    assert.doesNotMatch(container.textContent, /At least \d+ characters\./u);
  });

  test("a sign-up the gate refused, sent back with ?error=, offers the waitlist", () => {
    const html = renderToStaticMarkup(
      withQueries(
        <AuthForm
          type="register"
          githubEnabled
          passwordResetEnabled
          nextPath="/workspaces"
          initial={attemptOnLoad({ error: SIGN_UP_NOT_APPROVED })}
        />,
      ),
    );
    assert.match(html, /role="alert"/u);
    assert.match(html, /invite-only for now, and that address isn&#x27;t let in yet/u);
    assert.match(html, />Join the waitlist</u);
  });

  test("any other code says the sign-in didn't finish, and offers no waitlist", () => {
    const html = renderToStaticMarkup(
      <AuthForm
        type="register"
        githubEnabled
        passwordResetEnabled
        nextPath="/workspaces"
        initial={attemptOnLoad({ error: "state_mismatch" })}
      />,
    );
    assert.match(html, /That sign-in didn&#x27;t finish \(state_mismatch\)/u);
    assert.doesNotMatch(html, /Join the waitlist/u);
    assert.doesNotMatch(formHtml("register"), /role="alert"/u);
  });
});

/** The form on a page with the app's query client, whose mutation cache toasts a failure. */
const mountResetRequest = async (t: TestContext) => {
  const toasts: string[] = [];
  t.mock.method(toast, "error", (message: string) => {
    toasts.push(message);
    return message;
  });
  const client = createQueryClient();
  client.setDefaultOptions({
    ...client.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });
  const page = await mount(
    <QueryClientProvider client={client}>
      <RequestPasswordResetForm />
    </QueryClientProvider>,
  );
  // A form submits only while it's in the document.
  document.body.append(page.container);
  t.after(async () => {
    await page.unmount();
    page.container.remove();
    client.clear();
  });
  // The form validates before it sends, so nothing is mutating yet right after the click: wait
  // for one more request to settle, then for React to show it.
  const answered = () =>
    client
      .getMutationCache()
      .findAll({ predicate: ({ state }) => state.status === "success" || state.status === "error" })
      .length;
  const request = async () => {
    const before = answered();
    const email = page.container.querySelector('input[name="email"]');
    assert.ok(email instanceof HTMLInputElement);
    await settled(() => typeInto(email, "ada@example.com"));
    await settled(() => buttonNamed("Request Password Reset", page.container)?.click());
    await settledUntil(() => answered() > before);
    await settled();
  };
  return { container: page.container, request, toasts };
};

describe("RequestPasswordResetForm", () => {
  test("a request the server never answered says so, and the form stays to try again", async (t) => {
    respond = () => Promise.reject(new TypeError("Failed to fetch"));
    const { container, request, toasts } = await mountResetRequest(t);
    await request();
    assert.deepEqual(toasts, ["Failed to fetch"]);
    assert.ok(buttonNamed("Request Password Reset", container), "the form is still there");
  });

  test("a refusal shows better-auth's reason, in our words when it sends no email", async (t) => {
    const { request, toasts } = await mountResetRequest(t);
    respond = () =>
      Promise.resolve(
        Response.json({ code: "TOO_MANY", message: "Too many requests." }, { status: 429 }),
      );
    await request();
    respond = () =>
      Promise.resolve(
        Response.json(
          { code: "RESET_PASSWORD_DISABLED", message: "Reset password isn't enabled" },
          { status: 400 },
        ),
      );
    await request();
    assert.equal(toasts[0], "Too many requests.");
    assert.match(toasts[1] ?? "", /sends no email, so passwords can't be reset here/u);
    assert.equal(toasts.length, 2);
  });

  test("once the link is sent, the form gives way to saying so", async (t) => {
    respond = () => Promise.resolve(Response.json({ status: true }));
    const { container, request, toasts } = await mountResetRequest(t);
    await request();
    assert.match(container.textContent, /a password reset link is on its way/u);
    assert.equal(buttonNamed("Request Password Reset", container), undefined);
    assert.deepEqual(toasts, []);
  });
});
