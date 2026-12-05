/**
 * The bridge's wire format, both ways: a body is frames back to back, each a tunnel id (16 bytes),
 * its sequence number (u32), its kind (u8) and its payload (u32 length, then the bytes). A tunnel's
 * frames number from 0 in each direction: `open` first (the server asking, the bridge answering
 * that it connected), then `data`, then at most one `close`, whose payload is `code\nmessage`.
 */
export const FRAME_KINDS = ["data", "open", "close"] as const;

type FrameKind = (typeof FRAME_KINDS)[number];

export interface Frame {
  kind: FrameKind;
  payload: Uint8Array;
  seq: number;
  tunnel: string;
}

const TUNNEL_BYTES = 16;
const HEADER_BYTES = TUNNEL_BYTES + 4 + 1 + 4;

/** A write larger than this goes as several frames. */
export const MAX_FRAME_PAYLOAD = 64 * 1024;

/** The most a poll answers or a post may carry. */
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

const MAX_HELD_FRAMES = 64;

export const FRAME_CONTENT_TYPE = "application/octet-stream";

export class FrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameError";
  }
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;

const tunnelBytes = (tunnel: string) => {
  const hex = tunnel.toLowerCase();

  if (!UUID.test(hex)) {
    throw new FrameError(`"${tunnel}" isn't a tunnel id.`);
  }

  const digits = hex.replaceAll("-", "");

  return Uint8Array.from({ length: TUNNEL_BYTES }, (_, index) =>
    Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16),
  );
};

const tunnelOf = (bytes: Uint8Array) => {
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const encodeFrames = (frames: readonly Frame[]) => {
  const size = frames.reduce((total, frame) => total + HEADER_BYTES + frame.payload.length, 0);
  const body = new Uint8Array(size);
  const view = new DataView(body.buffer);
  let offset = 0;

  for (const frame of frames) {
    if (frame.payload.length > MAX_FRAME_PAYLOAD) {
      throw new FrameError("A frame's payload is over its limit.");
    }

    body.set(tunnelBytes(frame.tunnel), offset);
    view.setUint32(offset + TUNNEL_BYTES, frame.seq);
    view.setUint8(offset + TUNNEL_BYTES + 4, FRAME_KINDS.indexOf(frame.kind));
    view.setUint32(offset + TUNNEL_BYTES + 5, frame.payload.length);
    body.set(frame.payload, offset + HEADER_BYTES);
    offset += HEADER_BYTES + frame.payload.length;
  }

  return body;
};

export const decodeFrames = (body: Uint8Array) => {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const frames: Frame[] = [];
  let offset = 0;

  while (offset < body.length) {
    if (body.length - offset < HEADER_BYTES) {
      throw new FrameError("A frame is cut short.");
    }

    const kind = FRAME_KINDS[view.getUint8(offset + TUNNEL_BYTES + 4)];
    const length = view.getUint32(offset + TUNNEL_BYTES + 5);

    if (kind === undefined) {
      throw new FrameError("A frame is of no known kind.");
    }

    if (length > MAX_FRAME_PAYLOAD || body.length - offset - HEADER_BYTES < length) {
      throw new FrameError("A frame's payload is cut short or over its limit.");
    }

    frames.push({
      kind,
      payload: body.slice(offset + HEADER_BYTES, offset + HEADER_BYTES + length),
      seq: view.getUint32(offset + TUNNEL_BYTES),
      tunnel: tunnelOf(body.subarray(offset, offset + TUNNEL_BYTES)),
    });
    offset += HEADER_BYTES + length;
  }

  return frames;
};

/**
 * Frames as a body streams in, in chunks cut anywhere: each push answers the frames it completed
 * and keeps the rest for the next.
 */
export const frameReader = () => {
  let pending = new Uint8Array();

  return (chunk: Uint8Array) => {
    const joined = new Uint8Array(pending.length + chunk.length);
    joined.set(pending);
    joined.set(chunk, pending.length);
    const view = new DataView(joined.buffer);
    let complete = 0;

    while (joined.length - complete >= HEADER_BYTES) {
      const length = view.getUint32(complete + TUNNEL_BYTES + 5);

      if (length > MAX_FRAME_PAYLOAD) {
        throw new FrameError("A frame's payload is over its limit.");
      }

      if (joined.length - complete - HEADER_BYTES < length) {
        break;
      }

      complete += HEADER_BYTES + length;
    }

    pending = joined.slice(complete);

    return decodeFrames(joined.subarray(0, complete));
  };
};

/** Bytes as `data` frames of at most `MAX_FRAME_PAYLOAD`, numbered on from `seq`. */
export const dataFrames = (tunnel: string, seq: number, bytes: Uint8Array) =>
  Array.from({ length: Math.ceil(bytes.length / MAX_FRAME_PAYLOAD) }, (_, index) => ({
    kind: "data",
    payload: bytes.subarray(index * MAX_FRAME_PAYLOAD, (index + 1) * MAX_FRAME_PAYLOAD),
    seq: seq + index,
    tunnel,
  })) satisfies Frame[];

export interface CloseReason {
  /** One of the bridge's own codes (`BRIDGE_CLOSE_CODES`), a socket's code, or empty. */
  code: string;
  message: string;
}

export const closeFrame = (tunnel: string, seq: number, reason: CloseReason | null = null) =>
  ({
    kind: "close",
    payload: new TextEncoder().encode(reason === null ? "" : `${reason.code}\n${reason.message}`),
    seq,
    tunnel,
  }) satisfies Frame;

/** null for a plain close. */
export const closeReasonOf = (frame: Frame) => {
  const text = new TextDecoder().decode(frame.payload);

  if (text === "") {
    return null;
  }

  const newline = text.indexOf("\n");

  return (
    newline === -1
      ? { code: "", message: text }
      : { code: text.slice(0, newline), message: text.slice(newline + 1) }
  ) satisfies CloseReason;
};

const ABORT_SEQ = 0xff_ff_ff_ff;

/** Ends a tunnel the sender can't number a frame of (one it no longer knows, or all as it stops). */
export const abortFrame = (tunnel: string, reason: CloseReason) =>
  closeFrame(tunnel, ABORT_SEQ, reason);

/**
 * One tunnel's frames in order, from any order they arrive in. A frame already seen is dropped (a
 * retried post); one that never arrives fails the tunnel once too many wait behind it. An abort
 * comes through at once.
 */
export const frameOrder = () => {
  let next = 0;
  const held = new Map<number, Frame>();

  return (frame: Frame) => {
    if (frame.seq === ABORT_SEQ) {
      return [frame];
    }

    if (frame.seq < next || held.has(frame.seq)) {
      return [];
    }

    held.set(frame.seq, frame);

    if (held.size > MAX_HELD_FRAMES) {
      throw new FrameError(`Frame ${next} of tunnel ${frame.tunnel} was lost.`);
    }

    const ready: Frame[] = [];

    for (let found = held.get(next); found !== undefined; found = held.get(next)) {
      held.delete(next);
      ready.push(found);
      next += 1;
    }

    return ready;
  };
};
