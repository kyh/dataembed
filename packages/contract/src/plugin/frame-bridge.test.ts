import assert from "node:assert/strict";
import { on } from "node:events";
import { describe, mock, test } from "node:test";
import { runInNewContext } from "node:vm";
import type { MessagePort } from "node:worker_threads";
import { MessageChannel } from "node:worker_threads";

import { agentCatalog } from "../agent-catalog";
import type { JsonObject, JsonValue } from "../crm/value-schema";
import type { ContractPath } from "../index";
import { accessAt } from "../index";
import { mayCall } from "../procedure-access";
import type { ProcedurePath } from "../procedure-path";
import { MEMBER_ROLES } from "../workspace/workspace-schema";
import type {
  FrameCallAccess,
  FrameMessage,
  FrameNavigateTarget,
  FrameToastTone,
  HostMessage,
} from "./frame-bridge";
import {
  FRAME_CONNECT,
  FRAME_CSP,
  FRAME_HTML_MAX_BYTES,
  frameBodySchema,
  frameCallAllowed,
  frameDocument,
  frameMessageSchema,
  hostMessageSchema,
  panelCallVerdict,
} from "./frame-bridge";

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`;

const ACCESS = new Map<string, FrameCallAccess>([
  ["records.list", { callers: "agents", kind: "read" }],
  ["records.update", { callers: "agents", destructive: true, kind: "write" }],
  ["records.delete", { callers: "agents", irreversible: true, kind: "write" }],
  ["apiKeys.create", { callers: "people", kind: "write" }],
  ["views.create", { callers: "agents", kind: "write", scope: "admin" }],
  ["plugins.runAction", { callers: "agents", kind: "write", openWorld: true, scope: "write" }],
  [
    "plugins.create",
    { callers: "agents", invalidates: ["plugins"], kind: "write", scope: "write" },
  ],
]);
const NONCE = "00000000-0000-4000-8000-000000000000";

const fakeAccessAt = (path: readonly string[]) => ACCESS.get(path.join("."));

const isContractPath = (path: ProcedurePath): path is ContractPath => accessAt(path) !== undefined;

const parsedFrame = (message: JsonObject) => frameMessageSchema.safeParse(message);
const parsedHost = (message: JsonObject) => hostMessageSchema.safeParse(message);

describe("frameDocument", () => {
  test("the CSP meta comes first, before the bootstrap and any author markup", () => {
    const html =
      '<head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><p>Hi</p>';
    const document = frameDocument(html, NONCE);
    assert.ok(document.startsWith(`<!doctype html><html><head>${CSP_META}<script>`));
    assert.ok(document.indexOf(CSP_META) < document.indexOf(html));
    assert.ok(document.endsWith(`<body>${html}</body></html>`));
  });

  test("the policy blocks every fetch but inline script, inline style and data images", () => {
    assert.deepEqual(FRAME_CSP.split("; "), [
      "default-src 'none'",
      "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline'",
      "img-src data:",
      "base-uri 'none'",
      "form-action 'none'",
    ]);
  });

  test("takes only a nonce that stays a nonce in the bootstrap", () => {
    assert.throws(() => frameDocument("", '"</script><script>alert(1)//'));
    assert.throws(() => frameDocument("", "short"));
  });

  test("the bootstrap ends only where its script does", () => {
    const head = frameDocument("", NONCE).split("</head>")[0] ?? "";
    assert.equal(head.split("</script>").length, 2);
  });
});

describe("frame messages", () => {
  test("what a frame posts parses back to itself", () => {
    const messages: JsonObject[] = [
      { id: 0, input: { object: "people" }, path: "records.list", type: "call" },
      { height: 240, type: "resize" },
      { to: { object: "deals", view: "Pipeline" }, type: "navigate" },
      { to: { object: "deals", recordId: "42" }, type: "navigate" },
      { object: "people", recordId: "7", type: "openRecord" },
      { message: "Saved", tone: "success", type: "toast" },
    ];
    for (const message of messages) {
      assert.deepEqual(parsedFrame(message).data, message);
    }
    assert.deepEqual(parsedFrame({ message: "Saved", type: "toast" }).data, {
      message: "Saved",
      tone: "info",
      type: "toast",
    });
  });

  test("and nothing else does", () => {
    const refused: JsonObject[] = [
      { id: 0, path: "records", type: "call" },
      { id: -1, path: "records.list", type: "call" },
      { id: 0, path: "records.list", type: "call", workspace: "acme" },
      { height: -1, type: "resize" },
      { to: "/settings", type: "navigate" },
      { message: "", type: "toast" },
      { type: "eval" },
    ];
    for (const message of refused) {
      assert.equal(parsedFrame(message).success, false, JSON.stringify(message));
    }
  });

  test("what the host posts parses back to itself", () => {
    const messages: JsonObject[] = [
      { context: { recordId: "7" }, themeTokens: { background: "oklch(1 0 0)" }, type: "context" },
      { data: { rows: [] }, id: 3, ok: true, type: "result" },
      { error: { code: "FORBIDDEN", message: "No" }, id: 3, ok: false, type: "result" },
      { type: "invalidate" },
    ];
    for (const message of messages) {
      assert.deepEqual(parsedHost(message).data, message);
    }
    const both = { data: 1, error: { code: "X", message: "" }, id: 0, ok: false, type: "result" };
    assert.equal(parsedHost(both).success, false);
    const dashed = { context: {}, themeTokens: { "--bg": "red" }, type: "context" };
    assert.equal(parsedHost(dashed).success, false);
  });

  test("a frame body declares each call once, in at most 256 KB of HTML", () => {
    const body = { calls: ["records.list"], html: "<p>Hi</p>", kind: "frame" };
    const parses = (overrides: JsonObject) =>
      frameBodySchema.safeParse({ ...body, ...overrides }).success;
    assert.equal(parses({}), true);
    assert.equal(parses({ calls: ["records.list", "records.list"] }), false);
    assert.equal(parses({ calls: ["records_list"] }), false);
    const wide = "é".repeat(FRAME_HTML_MAX_BYTES / 2);
    assert.equal(parses({ html: wide }), true);
    assert.equal(parses({ html: `${wide}x` }), false);
  });
});

describe("frameCallAllowed", () => {
  const declared = [...ACCESS.keys()];

  test("admits a declared, agent-callable procedure that can be undone, with its kind", () => {
    assert.deepEqual(frameCallAllowed("records.list", declared, fakeAccessAt), {
      allowed: true,
      destructive: false,
      kind: "read",
      path: ["records", "list"],
    });
    assert.deepEqual(frameCallAllowed("records.update", declared, fakeAccessAt), {
      allowed: true,
      destructive: true,
      kind: "write",
      path: ["records", "update"],
    });
  });

  test("refuses an undeclared, unknown, people-only, irreversible, admin, open-world or plugin write", () => {
    const refused: [string, readonly string[], RegExp][] = [
      ["records.update", ["records.list"], /isn't among the calls/u],
      ["records.nope", [...declared, "records.nope"], /isn't a procedure/u],
      ["apiKeys.create", declared, /people only/u],
      ["records.delete", declared, /can't be undone/u],
      ["views.create", declared, /owners and admins/u],
      ["plugins.runAction", declared, /outside the workspace/u],
      ["plugins.create", declared, /changes plugins/u],
    ];
    for (const [name, list, reason] of refused) {
      const verdict = frameCallAllowed(name, list, fakeAccessAt);
      assert.ok(!verdict.allowed && reason.test(verdict.reason), name);
    }
  });

  test("reads the contract's own declarations", () => {
    assert.deepEqual(frameCallAllowed("records.list", ["records.list"], accessAt), {
      allowed: true,
      destructive: false,
      kind: "read",
      path: ["records", "list"],
    });
    for (const name of [
      "dataSources.testConnection",
      "plugins.runAction",
      "views.create",
      "plugins.create",
      "activity.undo",
      "views.saveForEveryone",
    ]) {
      assert.equal(panelCallVerdict(name, accessAt).allowed, false, name);
    }
    assert.ok(panelCallVerdict("records.update", accessAt).allowed);
  });

  test("a panel never needs the viewer's role: every role may call what a panel may", () => {
    const panelCallable = agentCatalog().filter(
      (tool) => panelCallVerdict(tool.path.join("."), accessAt).allowed,
    );
    assert.ok(panelCallable.length > 0);
    for (const { path } of panelCallable) {
      for (const role of MEMBER_ROLES) {
        assert.ok(isContractPath(path) && mayCall(path, role), `${path.join(".")} as ${role}`);
      }
    }
  });
});

/** What the bootstrap posts the page around it. */
interface Posted {
  message: JsonValue;
  targetOrigin: string;
  transfer: readonly MessagePort[];
}

interface FrameEvents {
  context: JsonObject;
  invalidate: null;
}

/** What the bootstrap puts on `window.dataembed`. */
interface FrameApi {
  call: (path: string, input?: JsonValue) => Promise<JsonValue | undefined>;
  readonly context: JsonObject | null;
  navigate: (to: FrameNavigateTarget) => void;
  on: <E extends keyof FrameEvents>(
    event: E,
    handler: (value: FrameEvents[E]) => void,
  ) => () => void;
  openRecord: (object: string, recordId: string) => void;
  toast: (message: string, tone?: FrameToastTone) => void;
}

interface FakeFrame {
  dataembed?: FrameApi;
  innerWidth: number;
  parent: {
    postMessage: (message: JsonValue, targetOrigin: string, transfer: MessagePort[]) => void;
  };
}

/** A frame's window `innerWidth` wide, and what it posted its parent. */
const fakeFrame = (innerWidth: number) => {
  const posted: Posted[] = [];
  const frame: FakeFrame = {
    innerWidth,
    parent: {
      postMessage: (message, targetOrigin, transfer) => {
        posted.push({ message, targetOrigin, transfer });
      },
    },
  };
  return { frame, posted };
};

class FakeResizeObserver {
  readonly #onResize: () => void;

  constructor(onResize: () => void) {
    this.#onResize = onResize;
  }

  observe() {
    this.#onResize();
  }
}

/** Runs the bootstrap in `frame`, as a document with a root `height` tall and the theme tokens it set. */
const bootstrapIn = (frame: FakeFrame, height: number) => {
  const tokens = new Map<string, string>();
  const documentElement = {
    getBoundingClientRect: () => ({ height }),
    style: { setProperty: (name: string, value: string) => tokens.set(name, value) },
  };
  const script = /<script>(?<code>[\s\S]*)<\/script>/u.exec(frameDocument("", NONCE))?.groups?.code;
  runInNewContext(script ?? "", {
    MessageChannel,
    ResizeObserver: FakeResizeObserver,
    console,
    document: { documentElement },
    window: frame,
  });
  return tokens;
};

const hostEnd = (port: MessagePort) => {
  const posted = on(port, "message");
  return {
    next: async (): Promise<FrameMessage> => {
      const { value } = await posted.next();
      return frameMessageSchema.parse(value?.[0]);
    },
    post: (message: HostMessage) => port.postMessage(message),
  };
};

describe("the bootstrap", () => {
  test(
    "hands its parent a port of its own as it starts, then speaks the protocol over it",
    {
      timeout: 5000,
    },
    async () => {
      const { frame, posted } = fakeFrame(800);
      const tokens = bootstrapIn(frame, 120.2);
      const api = frame.dataembed;
      assert.ok(api);
      assert.equal(api.context, null);
      const listed = api.call("records.list", { object: "people" });

      const port1 = posted[0]?.transfer[0];
      assert.ok(port1);
      const host = hostEnd(port1);

      try {
        // Cloned: what the frame's realm made has its own prototypes.
        assert.deepEqual(
          posted.map(({ message, targetOrigin, transfer }) => [
            structuredClone(message),
            targetOrigin,
            transfer.length,
          ]),
          [[{ nonce: NONCE, type: FRAME_CONNECT }, "*", 1]],
        );
        assert.deepEqual(await host.next(), { height: 121, type: "resize" });
        assert.deepEqual(await host.next(), {
          id: 0,
          input: { object: "people" },
          path: "records.list",
          type: "call",
        });
        host.post({ data: { rows: [] }, id: 0, ok: true, type: "result" });
        assert.deepEqual(await listed, { rows: [] });

        const refused = api.call("records.delete", {});
        const refusedCall = await host.next();
        assert.equal(refusedCall.type, "call");
        host.post({
          error: { code: "FORBIDDEN", message: "No" },
          id: 1,
          ok: false,
          type: "result",
        });
        await assert.rejects(refused, { code: "FORBIDDEN", message: "No" });

        const contexts = mock.fn();
        const invalidations = mock.fn();
        api.on("context", contexts);
        api.on("invalidate", invalidations);
        const context = { recordId: "7" };
        host.post({ context, themeTokens: { background: "#fff" }, type: "context" });
        host.post({ type: "invalidate" });
        // A port delivers in order: once this call answers, the messages posted before it were handled.
        const settled = api.call("records.list");
        await host.next();
        host.post({ id: 2, ok: true, type: "result" });
        assert.equal(await settled, undefined);
        // Spread: a call from the frame's realm hands its arguments in that realm's array.
        assert.deepEqual(
          contexts.mock.calls.map((call) => [...call.arguments]),
          [[context]],
        );
        assert.deepEqual(
          invalidations.mock.calls.map((call) => [...call.arguments]),
          [[null]],
        );
        assert.deepEqual(api.context, context);
        assert.equal(tokens.get("--background"), "#fff");

        api.navigate({ object: "deals", recordId: "42" });
        api.openRecord("people", "7");
        api.toast("Saved");
        assert.deepEqual(await host.next(), {
          to: { object: "deals", recordId: "42" },
          type: "navigate",
        });
        assert.deepEqual(await host.next(), {
          object: "people",
          recordId: "7",
          type: "openRecord",
        });
        assert.deepEqual(await host.next(), { message: "Saved", tone: "info", type: "toast" });
      } finally {
        port1.close();
      }
    },
  );

  test("says nothing of its height while it has no box, out of view", async () => {
    const { frame, posted } = fakeFrame(0);
    bootstrapIn(frame, 0);
    const port = posted[0]?.transfer[0];
    assert.ok(port);
    const host = hostEnd(port);
    try {
      frame.dataembed?.toast("Hi");
      assert.deepEqual(await host.next(), { message: "Hi", tone: "info", type: "toast" });
    } finally {
      port.close();
    }
  });
});
