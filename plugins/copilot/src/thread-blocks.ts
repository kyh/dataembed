import { hasText } from "./thread-state.ts";
import type { ThreadItem, ToolCall } from "./thread-state.ts";

export type MessageItem = Extract<ThreadItem, { kind: "message" }>;

export type Block =
  | { item: MessageItem; kind: "message" }
  | {
      calls: ToolCall[];
      id: string;
      kind: "trace";
      /** From an earlier turn: its held calls show just while they wait. */
      waitingOnly?: boolean;
    };

/** A thread as it reads: its messages, and the calls made between two of them as one trace. */
export const toBlocks = (items: readonly ThreadItem[]) => {
  const blocks: Block[] = [];

  for (const item of items) {
    const last = blocks.at(-1);

    if (item.kind === "message") {
      if (hasText(item)) {
        blocks.push({ item, kind: "message" });
      }
    } else if (last?.kind === "trace") {
      last.calls.push(item.call);
    } else {
      blocks.push({ calls: [item.call], id: item.id, kind: "trace" });
    }
  }

  return blocks;
};

const STEPS_SHOWN = 2;

const waits = ({ step }: ToolCall) => step.kind === "held";

const stays = (call: ToolCall) =>
  waits(call) || call.step.kind === "failed" || call.step.kind === "running";

const keep = (blocks: readonly Block[], kept: (call: ToolCall) => boolean) => {
  const left: Block[] = [];

  for (const block of blocks) {
    if (block.kind === "message") {
      left.push(block);
    } else {
      const calls = block.calls.filter(kept);

      if (calls.length > 0) {
        left.push({ ...block, calls });
      }
    }
  }

  return left;
};

/**
 * What a peek shows: the last thing the person asked and the copilot's latest steps, until its
 * reply takes their place. A call that waits on the person, runs or failed always shows, and one
 * from an earlier turn while it still waits. `asking`: the next question is already on its way,
 * so the whole thread is an earlier turn.
 */
export const latestTurn = (blocks: readonly Block[], asking: boolean) => {
  const asked = asking
    ? blocks.length
    : blocks.findLastIndex((block) => block.kind === "message" && block.item.role === "user");

  const start = Math.max(asked, 0);
  const turn = blocks.slice(start);
  const last = turn.at(-1);
  const replied = last?.kind === "message" && last.item.role === "agent";
  const calls = turn.flatMap((block) => (block.kind === "trace" ? block.calls : []));
  const recent = new Set(replied ? [] : calls.slice(-STEPS_SHOWN));

  const earlier = blocks
    .slice(0, start)
    .flatMap((block) => (block.kind === "trace" ? [{ ...block, waitingOnly: true }] : []));

  return [...keep(earlier, waits), ...keep(turn, (call) => recent.has(call) || stays(call))];
};
