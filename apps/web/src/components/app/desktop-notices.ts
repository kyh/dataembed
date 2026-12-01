import type { Approval } from "@repo/contract/approval/approval-schema";
import type { Job } from "@repo/contract/job/job-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { NOTICE_LIMITS } from "#/lib/desktop-bridge.ts";
import type { DesktopNotice } from "#/lib/desktop-bridge.ts";

/** The panels of Settings → AI & agents a notification opens. */
export const AI_PANEL_IDS = { approvals: "approvals", automations: "automations" } as const;

const clip = (text: string, max: number) => {
  const plain = text.replaceAll(/\s+/gu, " ").trim();

  return plain.length <= max ? plain : `${plain.slice(0, max - 1).trimEnd()}…`;
};

const noticeOf = (notice: DesktopNotice) =>
  ({
    ...notice,
    body: clip(notice.body, NOTICE_LIMITS.body),
    title: clip(notice.title, NOTICE_LIMITS.title),
  }) satisfies DesktopNotice;

export const approvalNotice = (workspace: string, approval: Approval) =>
  noticeOf({
    body: `${approval.summary}, asked by ${approval.requester.label}`,
    path: `${settingsHref(workspace, "ai")}#${AI_PANEL_IDS.approvals}`,
    tag: `approval:${approval.id}`,
    title: "Waiting for your approval",
  });

const RUN_TITLES = {
  done: "Automation run finished",
  failed: "Automation run failed",
  outOfBudget: "Automation run stopped: out of budget",
} as const;

type EndedRun = Extract<Job, { endedAt: string }> & { status: keyof typeof RUN_TITLES };

const isEndedRun = (job: Job): job is EndedRun =>
  job.kind === "automation" &&
  (job.status === "done" || job.status === "failed" || job.status === "outOfBudget");

/** The runs worth a notification: an automation's, ended on its own; one a person cancelled isn't. */
export const endedRuns = (jobs: readonly Job[]) => jobs.filter(isEndedRun);

export const runNotice = (workspace: string, run: EndedRun) =>
  noticeOf({
    body: run.title,
    path: `${settingsHref(workspace, "ai")}#${AI_PANEL_IDS.automations}`,
    tag: `run:${run.id}`,
    title: RUN_TITLES[run.status],
  });

/**
 * What is new since the last look: none at the first, which only learns what is already there,
 * so opening the app never announces what was waiting before it.
 */
export const freshSince = <T extends { id: string }>(
  known: readonly string[] | undefined,
  items: readonly T[],
) => (known === undefined ? [] : items.filter((item) => !known.includes(item.id)));
