import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Frame } from "./bridge-frames.ts";
import {
  abortFrame,
  closeFrame,
  closeReasonOf,
  dataFrames,
  decodeFrames,
  encodeFrames,
  FrameError,
  frameOrder,
  frameReader,
  MAX_FRAME_PAYLOAD,
} from "./bridge-frames.ts";
import {
  formatPairingCode,
  normalizePairingCode,
  pairingCodeOfKey,
  uniqueComputerName,
} from "./bridge-schema.ts";

const TUNNEL = "1f0e2d3c-4b5a-4968-8776-655443322110";
const OTHER = "00000000-0000-4000-8000-0000000000ff";

const bytes = (text: string) => new TextEncoder().encode(text);

const data = (seq: number, text: string, tunnel = TUNNEL) =>
  ({ kind: "data", payload: bytes(text), seq, tunnel }) satisfies Frame;

describe("the bridge's frames", () => {
  test("encode and decode back to the same frames, of every kind and tunnel", () => {
    const frames: Frame[] = [
      { kind: "open", payload: new Uint8Array(), seq: 0, tunnel: TUNNEL },
      data(1, "SELECT 1"),
      data(0, "", OTHER),
      closeFrame(TUNNEL, 2, { code: "ECONNREFUSED", message: "connect ECONNREFUSED" }),
    ];

    assert.deepEqual(decodeFrames(encodeFrames(frames)), frames);
    assert.deepEqual(decodeFrames(new Uint8Array()), []);
  });

  test("a body cut short, of an unknown kind or over the payload limit is refused", () => {
    const body = encodeFrames([data(0, "hello")]);
    assert.throws(() => decodeFrames(body.subarray(0, -1)), FrameError);
    assert.throws(() => decodeFrames(body.subarray(0, 10)), FrameError);

    const unknownKind = Uint8Array.from(body);
    unknownKind[20] = 9;
    assert.throws(() => decodeFrames(unknownKind), FrameError);

    const oversized = Uint8Array.from(body);
    new DataView(oversized.buffer).setUint32(21, MAX_FRAME_PAYLOAD + 1);
    assert.throws(() => decodeFrames(oversized), FrameError);
    assert.throws(() => encodeFrames([data(0, "x", "not-a-tunnel")]), FrameError);
  });

  test("a large write goes as numbered frames of at most the payload limit", () => {
    const frames = dataFrames(TUNNEL, 5, new Uint8Array(MAX_FRAME_PAYLOAD * 2 + 1));
    assert.deepEqual(
      frames.map(({ payload, seq }) => [seq, payload.length]),
      [
        [5, MAX_FRAME_PAYLOAD],
        [6, MAX_FRAME_PAYLOAD],
        [7, 1],
      ],
    );
  });

  test("a streamed body decodes however its chunks are cut", () => {
    const body = encodeFrames([data(0, "first"), data(1, "second"), data(2, "")]);
    const read = frameReader();
    const decoded: Frame[] = [];

    for (let offset = 0; offset < body.length; offset += 7) {
      decoded.push(...read(body.subarray(offset, offset + 7)));
    }

    assert.deepEqual(decoded, decodeFrames(body));
  });

  test("a close says why, or nothing for a plain one", () => {
    assert.equal(closeReasonOf(closeFrame(TUNNEL, 1)), null);
    assert.deepEqual(closeReasonOf(closeFrame(TUNNEL, 1, { code: "", message: "bye\nnow" })), {
      code: "",
      message: "bye\nnow",
    });
  });
});

describe("a tunnel's frame order", () => {
  test("puts frames back in order, drops repeats, and lets an abort through at once", () => {
    const accept = frameOrder();
    assert.deepEqual(accept(data(1, "b")), []);
    assert.deepEqual(
      accept(data(0, "a")).map(({ seq }) => seq),
      [0, 1],
    );
    assert.deepEqual(accept(data(0, "a")), []);
    assert.deepEqual(accept(data(1, "b")), []);

    const abort = abortFrame(TUNNEL, { code: "STOPPED", message: "The bridge stopped." });
    assert.deepEqual(accept(abort), [abort]);
  });

  test("fails a tunnel once too many frames wait behind one that never came", () => {
    const accept = frameOrder();

    assert.throws(() => {
      for (let seq = 1; seq < 100; seq += 1) {
        accept(data(seq, "x"));
      }
    }, FrameError);
  });
});

describe("computer names", () => {
  test("a name the workspace has, in any case, gets the first free number", () => {
    assert.equal(uniqueComputerName("MacBook Pro", []), "MacBook Pro");
    assert.equal(uniqueComputerName("MacBook Pro", ["Kim's Mac"]), "MacBook Pro");
    assert.equal(uniqueComputerName("MacBook Pro", ["macbook pro"]), "MacBook Pro (2)");
    assert.equal(
      uniqueComputerName("MacBook Pro", ["MacBook Pro", "MacBook Pro (2)"]),
      "MacBook Pro (3)",
    );
  });
});

describe("pairing codes", () => {
  test("read as typed, with or without the dash, in any case; anything else is no code", () => {
    assert.equal(normalizePairingCode(" k7qm-3xrt "), "K7QM3XRT");
    assert.equal(normalizePairingCode("K7QM3XRT"), "K7QM3XRT");
    assert.equal(normalizePairingCode("K7QM-3XR"), null);
    assert.equal(normalizePairingCode("K7QM-3XRI"), null);
    assert.equal(formatPairingCode("K7QM3XRT"), "K7QM-3XRT");
  });

  test("a pairing key shows the same code wherever it is read, from its first eight bytes", () => {
    const key = `00011f20ff7e${"ab".repeat(26)}`;

    assert.equal(pairingCodeOfKey(key), "01Z0-ZYBB");
    assert.equal(pairingCodeOfKey(key), pairingCodeOfKey(`${key.slice(0, 16)}${"0".repeat(48)}`));
    assert.notEqual(pairingCodeOfKey(key), pairingCodeOfKey(`01${key.slice(2)}`));
    assert.equal(normalizePairingCode(pairingCodeOfKey(key)), "01Z0ZYBB");
  });
});
