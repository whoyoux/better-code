import { errorDisplayMessage } from "@better-code/client-runtime/errors";
import type {
  FactoryActionReason,
  FactoryAttemptOutcome,
  FactoryAttemptPhase,
  FactoryAttentionKind,
  FactoryColumn,
  FactoryDifficulty,
  FactoryEventKind,
  FactoryFindingStatus,
  FactoryMergeError,
  FactoryMergeProblem,
  FactoryRequest,
  FactoryStageStatus,
  FactoryStatus,
  FactoryUsageRole,
} from "@better-code/contracts";
import { type Msg, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

type Copy = Msg | string;

export const FACTORY_COLUMN_LABELS: Record<FactoryColumn, Copy> = {
  todo: msg({ context: "AI Factory board column" })`To do`,
  in_progress: msg({ context: "AI Factory board column" })`In progress`,
  test: msg({ context: "AI Factory board column, tasks being tested" })`Test`,
  review: msg({ context: "AI Factory board column, tasks in code review" })`Review`,
  done: msg({ context: "AI Factory board column" })`Done`,
};

export const FACTORY_DIFFICULTY_LABELS: Record<FactoryDifficulty, Copy> = {
  easy: msg({ context: "difficulty of a coding task" })`Easy`,
  medium: msg({ context: "difficulty of a coding task" })`Medium`,
  hard: msg({ context: "difficulty of a coding task" })`Hard`,
};

export const FACTORY_STATUS_LABELS: Record<FactoryStatus, Copy> = {
  planning: msg({ context: "AI Factory status" })`Planning`,
  running: msg({ context: "AI Factory status" })`Running`,
  paused: msg({ context: "AI Factory status" })`Paused`,
  awaiting_approval: msg({ context: "AI Factory status" })`Stage done, waiting`,
  completed: msg({ context: "AI Factory status" })`Completed`,
  cancelled: msg({ context: "AI Factory status" })`Cancelled`,
};

export const FACTORY_STAGE_STATUS_LABELS: Record<FactoryStageStatus, Copy> = {
  pending: msg({ context: "status of a stage of a plan" })`Not started`,
  active: msg({ context: "status of a stage of a plan" })`In progress`,
  checking: msg({ context: "status of a stage of a plan" })`Testing the whole stage`,
  reviewing: msg({ context: "status of a stage of a plan" })`Reviewing the whole stage`,
  done: msg({ context: "status of a stage of a plan" })`Done`,
};

export const FACTORY_ATTENTION_LABELS: Record<FactoryAttentionKind, Copy> = {
  human_review: msg("Ready for your review"),
  stopped: msg("Stopped"),
  run_failed: msg("The agent's run broke"),
  help_needed: msg("The agent needs a decision"),
  model_needed: msg("Needs a model"),
  stronger_model_needed: msg("Failed twice, a stronger model needs your OK"),
  attempts_exhausted: msg("Out of attempts"),
  merge_conflict: msg("Conflicts with finished work"),
};

export const FACTORY_PHASE_LABELS: Record<FactoryAttemptPhase, Copy> = {
  working: msg({ context: "what an attempt at a task is doing" })`Working`,
  testing: msg({ context: "what an attempt at a task is doing" })`Being tested`,
  reviewing: msg({ context: "what an attempt at a task is doing" })`In review`,
  awaiting_human: msg({ context: "what an attempt at a task is doing" })`Waiting for you`,
  merging: msg({ context: "what an attempt at a task is doing" })`Merging`,
  ended: msg({ context: "what an attempt at a task is doing" })`Ended`,
};

export const FACTORY_OUTCOME_LABELS: Record<FactoryAttemptOutcome, Copy> = {
  passed: msg({ context: "how an attempt at a task ended" })`Passed`,
  test_failed: msg({ context: "how an attempt at a task ended" })`Failed the test`,
  review_rejected: msg({ context: "how an attempt at a task ended" })`Rejected in review`,
  human_rejected: msg({ context: "how an attempt at a task ended" })`Sent back by you`,
  merge_conflict: msg({ context: "how an attempt at a task ended" })`Merge conflict`,
  run_failed: msg({ context: "how an attempt at a task ended" })`Run broke`,
  needs_help: msg({ context: "how an attempt at a task ended" })`Asked for help`,
  stopped: msg({ context: "how an attempt at a task ended" })`Stopped`,
};

export const FACTORY_ROLE_LABELS: Record<FactoryUsageRole, Copy> = {
  orchestrator: msg({ context: "role of an agent" })`Orchestrator`,
  worker: msg({ context: "role of an agent, the one that writes the code" })`Work`,
  tester: msg({ context: "role of an agent, the one that tests the code" })`Test`,
  reviewer: msg({ context: "role of an agent, the one that reviews the code" })`Review`,
};

export const FACTORY_REQUEST_LABELS: Record<FactoryRequest["kind"], Copy> = {
  question: msg("The agent has a question"),
  approval: msg("The agent needs your permission"),
};

export const FACTORY_FINDING_RESULT_LABELS: Record<
  Extract<FactoryFindingStatus, "dismissed" | "converted">,
  Copy
> = {
  dismissed: msg({ context: "state of a code review comment" })`Dismissed`,
  converted: msg({ context: "state of a code review comment" })`Now a task`,
};

export const FACTORY_EVENT_LABELS: Record<FactoryEventKind, Copy> = {
  factory_created: msg("Factory created"),
  plan_saved: msg("Plan saved"),
  settings_changed: msg("Options changed"),
  factory_started: msg("Factory started"),
  factory_paused: msg("Factory paused"),
  factory_resumed: msg("Factory resumed"),
  factory_completed: msg("Factory completed"),
  factory_cancelled: msg("Factory cancelled"),
  factory_merged: msg("Result merged"),
  cost_limit_reached: msg("Cost limit reached"),
  stage_added: msg("Stage added"),
  stage_started: msg("Stage started"),
  stage_check_started: msg("Testing the whole stage"),
  stage_failed: msg("The stage as a whole did not pass"),
  stage_approval_needed: msg("Waiting for you to start the next stage"),
  stage_done: msg("Stage done"),
  task_added: msg("Task added"),
  task_edited: msg("Task edited"),
  task_removed: msg("Task removed"),
  task_started: msg("Work on a task started"),
  task_test_started: msg("Test started"),
  task_test_failed: msg("Test failed"),
  task_review_started: msg("Test passed, review started"),
  task_review_rejected: msg("Rejected in review"),
  task_sent_back: msg("Task sent back"),
  task_accepted: msg("Task accepted"),
  task_merge_conflict: msg("Conflict with finished work"),
  task_attention: msg("Needs a decision"),
  task_stopped: msg("Task stopped"),
  task_retried: msg("Task tried again"),
  task_done: msg("Task done"),
  finding_resolved: msg("Review comment settled"),
  question_passed_on: msg("Question passed on to you"),
};

const MERGE_PROBLEM_LABELS: Record<FactoryMergeProblem, (branch: string, files: string) => Copy> = {
  nothing_to_merge: () => msg("The factory has not finished anything yet."),
  no_base_branch: () => msg("The project was on no branch when the factory started."),
  other_branch: (branch) =>
    msg`The project has another branch checked out. Switch it to ${{ branch }} and try again.`,
  merge_in_progress: () => msg("The project is in the middle of another merge. Finish that first."),
  conflict: (branch, files) =>
    msg`It conflicts with what ${{ branch }} has now, in: ${{ files }}. Your files are as they were.`,
  unreadable: () => msg("The project's folder could not be read."),
  refused: () =>
    msg("Git refused, usually because changes you have not committed touch the same files."),
};

export function factoryMergeErrorText(error: unknown, messages: MessageResolver): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "FactoryMergeError"
  ) {
    const { branch, files, problem } = error as FactoryMergeError;
    return messages(MERGE_PROBLEM_LABELS[problem](branch ?? "", files.join(", ")));
  }
  return errorDisplayMessage(error, messages) ?? messages(msg("An error occurred."));
}

const REASON_LABELS: Record<FactoryActionReason, Copy> = {
  factory_disabled: msg("AI Factory is turned off in Settings."),
  thread_has_factory: msg("This thread already runs a factory."),
  user_only: msg("Only you can do this."),
  wrong_status: msg("The factory or stage is not in a state that allows this."),
  plan_empty: msg("The plan needs at least one stage, and every stage needs a task."),
  duplicate_task: msg("Two tasks have the same number."),
  stage_missing: msg("The stage does not exist."),
  stage_done: msg("The stage is already done."),
  task_missing: msg("The task does not exist."),
  task_started: msg("Only a task in To do can be edited."),
  task_not_ready: msg("The task cannot start yet."),
  dependency_missing: msg("The task depends on a task that does not exist."),
  dependency_later_stage: msg("A task cannot depend on a task of a later stage."),
  dependency_cycle: msg("The dependencies form a cycle."),
  criteria_missing: msg("The task has no acceptance criteria."),
  model_missing: msg("No model is chosen."),
  parallel_limit: msg("The number of parallel tasks is above the limit in Settings."),
  attempt_moved_on: msg("The attempt is no longer in this phase."),
  question_missing: msg("No agent waits for an answer to this question."),
  finding_missing: msg("The finding does not exist or is already resolved."),
};

export function factoryReasonText(
  problem: { readonly reason: FactoryActionReason; readonly taskNumbers: ReadonlyArray<number> },
  messages: MessageResolver,
): string {
  const tasks = problem.taskNumbers.map((number) => `#${number}`).join(", ");
  return `${tasks === "" ? "" : `${tasks}: `}${messages(REASON_LABELS[problem.reason])}`;
}

export function factoryErrorText(error: unknown, messages: MessageResolver): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "FactoryActionError" &&
    "reason" in error &&
    "taskNumbers" in error
  ) {
    return factoryReasonText(error as Parameters<typeof factoryReasonText>[0], messages);
  }
  return errorDisplayMessage(error, messages) ?? messages(msg("An error occurred."));
}
