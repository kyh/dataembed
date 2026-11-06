import { applyLayoutOps, describeLayoutOp } from "@repo/contract/layout/apply-layout-ops";
import type {
  Audience,
  Layout,
  LayoutDoc,
  ResolvedSlot,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { keepOptions, resolveLayout } from "@repo/contract/layout/resolve-layout";
import type { SlotId } from "@repo/contract/plugin/slots";
import { isAdditiveSlot, SLOTS } from "@repo/contract/plugin/slots";

/**
 * What a `layouts_update` call would change, for its approval card: one line per op, who it is
 * for, and the slots whose sections change, before and after. The arrangement is computed with
 * the contract's own applier and resolver on the stored layout, as edit mode previews a draft;
 * options pass as given (`keepOptions`): the card compares placement, and the server parses
 * options when it writes.
 */

/** A slot whose shown sections change: their titles in order, before and after. */
export interface SlotChange {
  after: readonly string[];
  before: readonly string[];
  slot: SlotId;
  /** The slot as people know it ("Record tabs", "Sidebar"). */
  title: string;
}

export interface LayoutChange {
  audience: Audience;
  /** One line per op ("Hide Related records", "Move Activity to the sidebar, after Fields"). */
  lines: readonly string[];
  /**
   * The slots whose shown sections change; null when the stored layout isn't known (yet) or the
   * ops don't apply to it (the server would refuse them), which leaves the lines.
   */
  slots: readonly SlotChange[] | null;
}

export const AUDIENCE_LABELS: Record<Audience, string> = {
  everyone: "For everyone",
  me: "Only for you",
};

/** What a slot shows: every shown section of an additive slot, an exclusive one's occupant. */
const shownTitles = (resolved: ResolvedSlot): string[] => {
  if (isAdditiveSlot(resolved.slot)) {
    return resolved.sections.filter((section) => section.shown).map((section) => section.title);
  }
  const occupant = resolved.sections.find((section) => section.id === resolved.occupant);
  return occupant ? [occupant.title] : [];
};

const sameTitles = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((title, index) => title === b[index]);

/** The slots whose shown sections differ between two resolutions of the same surface. */
const changedSlots = (before: readonly ResolvedSlot[], after: readonly ResolvedSlot[]) =>
  after.flatMap((resolved): SlotChange[] => {
    const was = before.find((candidate) => candidate.slot === resolved.slot);
    const beforeTitles = was ? shownTitles(was) : [];
    const afterTitles = shownTitles(resolved);
    return sameTitles(beforeTitles, afterTitles)
      ? []
      : [
          {
            after: afterTitles,
            before: beforeTitles,
            slot: resolved.slot,
            title: SLOTS[resolved.slot].title,
          },
        ];
  });

/**
 * The change `input` proposes to `layout` (the stored layout of its target, or null while it
 * isn't known). Each side is the page as the audience sees it: for everyone, the layers up to
 * everyone's; for the person, every layer (edit mode's preview does the same).
 */
export const describeLayoutChange = (
  input: Pick<UpdateLayoutInput, "audience" | "ops">,
  layout: Layout | null,
): LayoutChange => {
  const titleOf = (id: string) =>
    layout?.contributions.find((contribution) => contribution.id === id)?.title ?? id;
  const lines = input.ops.map((op) => describeLayoutOp(op, titleOf));
  if (layout === null) {
    return { audience: input.audience, lines, slots: null };
  }
  const layers: Record<Audience, LayoutDoc> = {
    everyone: layout.layers.everyone.doc,
    me: layout.layers.me.doc,
  };
  const base = {
    contributions: layout.contributions,
    parseOptions: keepOptions,
    surface: layout.surface,
  };
  const applied = applyLayoutOps({ ...base, audience: input.audience, layers, ops: input.ops });
  if (!applied.ok) {
    return { audience: input.audience, lines, slots: null };
  }
  const before = resolveLayout({ ...base, layers, through: input.audience });
  const after = resolveLayout({
    ...base,
    layers: { ...layers, [input.audience]: applied.doc },
    through: input.audience,
  });
  return { audience: input.audience, lines, slots: changedSlots(before.slots, after.slots) };
};
