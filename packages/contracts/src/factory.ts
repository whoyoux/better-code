import * as Schema from "effect/Schema";

import {
  FactoryId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { UsageCostSource, UsageTokenTotals } from "./usage.ts";

/** `system` is the server itself, such as a test verdict moving a card. */
export const FactoryActor = Schema.Literals(["user", "orchestrator", "system"]);
export type FactoryActor = typeof FactoryActor.Type;

export const FactoryStatus = Schema.Literals([
  "planning",
  "running",
  "paused",
  "awaiting_approval",
  "completed",
  "cancelled",
]);
export type FactoryStatus = typeof FactoryStatus.Type;

export const FactoryAutonomy = Schema.Literals(["stop_after_stage", "run_to_end"]);
export type FactoryAutonomy = typeof FactoryAutonomy.Type;

export const FactoryReviewMode = Schema.Literals(["per_task", "per_stage", "off"]);
export type FactoryReviewMode = typeof FactoryReviewMode.Type;

export const FactoryModelProfile = Schema.Literals(["economical", "balanced", "best"]);
export type FactoryModelProfile = typeof FactoryModelProfile.Type;

export const FactoryDifficulty = Schema.Literals(["easy", "medium", "hard"]);
export type FactoryDifficulty = typeof FactoryDifficulty.Type;

/** The user's rules. A role without one is picked by the orchestrator. */
export const FactoryModelRules = Schema.Struct({
  easy: Schema.optionalKey(ModelSelection),
  medium: Schema.optionalKey(ModelSelection),
  hard: Schema.optionalKey(ModelSelection),
  tester: Schema.optionalKey(ModelSelection),
  reviewer: Schema.optionalKey(ModelSelection),
});
export type FactoryModelRules = typeof FactoryModelRules.Type;

/** The orchestrator's choice for roles that have no rule. */
export const FactoryCheckerPicks = Schema.Struct({
  tester: Schema.optionalKey(ModelSelection),
  reviewer: Schema.optionalKey(ModelSelection),
});
export type FactoryCheckerPicks = typeof FactoryCheckerPicks.Type;

export const FactoryCostLimitUsd = Schema.Number.check(Schema.isFinite(), Schema.isGreaterThan(0));

/** Where finished tasks are put together. The branch stays checked out in the factory's worktree. */
export const FactoryWorkspace = Schema.Struct({
  branch: TrimmedNonEmptyString,
  worktreePath: TrimmedNonEmptyString,
  /** The branch the project was on when the factory started. Null when it was on none. */
  baseBranch: Schema.NullOr(TrimmedNonEmptyString),
  /** What the project had checked out when the factory started. */
  baseCommit: TrimmedNonEmptyString,
  headCommit: TrimmedNonEmptyString,
});
export type FactoryWorkspace = typeof FactoryWorkspace.Type;

/** Something a working agent waits for. A question may be answered for the user, an approval never. */
export const FactoryRequest = Schema.Struct({
  /** The thread that asks, which can be a subagent of the one the factory started. */
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  kind: Schema.Literals(["question", "approval"]),
  /** The answer the orchestrator suggests. Null until it has passed the question on to the user. */
  proposal: Schema.NullOr(TrimmedNonEmptyString),
});
export type FactoryRequest = typeof FactoryRequest.Type;

export const Factory = Schema.Struct({
  id: FactoryId,
  projectId: ProjectId,
  orchestratorThreadId: ThreadId,
  title: TrimmedNonEmptyString,
  goal: TrimmedNonEmptyString,
  status: FactoryStatus,
  /** Why the factory paused itself. */
  problem: Schema.NullOr(Schema.String),
  /** Null until the first task is about to start. */
  workspace: Schema.NullOr(FactoryWorkspace),
  autonomy: FactoryAutonomy,
  reviewMode: FactoryReviewMode,
  modelProfile: FactoryModelProfile,
  modelRules: FactoryModelRules,
  checkerPicks: FactoryCheckerPicks,
  costLimitUsd: Schema.NullOr(FactoryCostLimitUsd),
  /** Nothing new starts until the user raises the limit. What runs goes on to the end of its task. */
  costLimitReached: Schema.Boolean,
  maxParallelTasks: PositiveInt,
  /** Task numbers are never reused once a factory runs. */
  nextTaskNumber: PositiveInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  /** When the user last merged the result into the base branch from here. */
  mergedAt: Schema.NullOr(IsoDateTime),
});
export type Factory = typeof Factory.Type;

export const FactoryStageStatus = Schema.Literals([
  "pending",
  "active",
  "checking",
  "reviewing",
  "done",
]);
export type FactoryStageStatus = typeof FactoryStageStatus.Type;

export const FactoryStage = Schema.Struct({
  /** Identity within the factory and its place in the order. */
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  goal: Schema.String,
  status: FactoryStageStatus,
  /** Why the check or review of the whole stage failed. The stage waits for fix tasks or a recheck. */
  problem: Schema.NullOr(Schema.String),
  /** Counts checks of the stage, so a verdict of an earlier check is not taken for this one's. */
  check: NonNegativeInt,
  /** How the stage as a whole was tested, once that passed. */
  checkSummary: Schema.NullOr(Schema.String),
  testerThreadId: Schema.NullOr(ThreadId),
  reviewerThreadId: Schema.NullOr(ThreadId),
  request: Schema.NullOr(FactoryRequest),
  /** The factory branch before the stage. Null in a stage that starts from the factory's base. */
  baseCommit: Schema.NullOr(TrimmedNonEmptyString),
});
export type FactoryStage = typeof FactoryStage.Type;

export const FactoryColumn = Schema.Literals(["todo", "in_progress", "test", "review", "done"]);
export type FactoryColumn = typeof FactoryColumn.Type;

export const FactoryAttentionKind = Schema.Literals([
  /** Passed every check and waits for the user to accept it. */
  "human_review",
  /** Stopped by a person; it does not start again until it is retried. */
  "stopped",
  /** The run broke, which says nothing about the quality of the work. */
  "run_failed",
  /** The worker cannot go on without a decision, or disagrees with what it was told to change. */
  "help_needed",
  /** No model is chosen for the next attempt. */
  "model_needed",
  /** Two attempts failed and no rule names a stronger model. */
  "stronger_model_needed",
  /** Failed again and again. The orchestrator decides first, then the user. */
  "attempts_exhausted",
  "merge_conflict",
]);
export type FactoryAttentionKind = typeof FactoryAttentionKind.Type;

export const FactoryAttention = Schema.Struct({
  kind: FactoryAttentionKind,
  audience: Schema.Literals(["user", "orchestrator"]),
  detail: Schema.NullOr(Schema.String),
});
export type FactoryAttention = typeof FactoryAttention.Type;

export const FactoryModelPick = Schema.Struct({
  selection: ModelSelection,
  reason: Schema.String,
});
export type FactoryModelPick = typeof FactoryModelPick.Type;

export const FactoryTask = Schema.Struct({
  number: PositiveInt,
  stageNumber: PositiveInt,
  /** Order within the stage. */
  position: NonNegativeInt,
  title: TrimmedNonEmptyString,
  description: Schema.String,
  acceptanceCriteria: Schema.Array(TrimmedNonEmptyString),
  dependsOn: Schema.Array(PositiveInt),
  difficulty: FactoryDifficulty,
  /** Chosen by hand on the card. */
  cardModel: Schema.NullOr(ModelSelection),
  orchestratorPick: Schema.NullOr(FactoryModelPick),
  /** Kept from the last attempt, so a rule changed since does not change a started task. */
  retryModel: Schema.NullOr(ModelSelection),
  /** What whoever retried the task wants the next attempt to know. */
  retryNote: Schema.NullOr(Schema.String),
  needsHumanReview: Schema.Boolean,
  column: FactoryColumn,
  attention: Schema.NullOr(FactoryAttention),
  cancelled: Schema.Boolean,
});
export type FactoryTask = typeof FactoryTask.Type;

export const FactoryAttemptPhase = Schema.Literals([
  "working",
  "testing",
  "reviewing",
  "awaiting_human",
  "merging",
  "ended",
]);
export type FactoryAttemptPhase = typeof FactoryAttemptPhase.Type;

export const FactoryAttemptOutcome = Schema.Literals([
  "passed",
  "test_failed",
  "review_rejected",
  "human_rejected",
  "merge_conflict",
  "run_failed",
  "needs_help",
  "stopped",
]);
export type FactoryAttemptOutcome = typeof FactoryAttemptOutcome.Type;

export const FactoryAttempt = Schema.Struct({
  taskNumber: PositiveInt,
  ordinal: PositiveInt,
  model: ModelSelection,
  phase: FactoryAttemptPhase,
  outcome: Schema.NullOr(FactoryAttemptOutcome),
  /** What this attempt was asked beyond the task itself, such as what the last one got wrong. */
  instructions: Schema.NullOr(Schema.String),
  /** What the worker says it did. */
  workSummary: Schema.NullOr(Schema.String),
  /** The work under test, with the factory branch merged in. */
  commitSha: Schema.NullOr(TrimmedNonEmptyString),
  request: Schema.NullOr(FactoryRequest),
  /** How the work was tested, once that passed. */
  testSummary: Schema.NullOr(Schema.String),
  /** What the last check said, or what the user wrote when sending it back. */
  note: Schema.NullOr(Schema.String),
  /** Null while the phase that needs the thread has not been launched. */
  workerThreadId: Schema.NullOr(ThreadId),
  testerThreadId: Schema.NullOr(ThreadId),
  reviewerThreadId: Schema.NullOr(ThreadId),
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
});
export type FactoryAttempt = typeof FactoryAttempt.Type;

export const FactoryFindingSeverity = Schema.Literals(["blocking", "minor"]);
export type FactoryFindingSeverity = typeof FactoryFindingSeverity.Type;

export const FactoryFindingStatus = Schema.Literals(["open", "fixed", "dismissed", "converted"]);
export type FactoryFindingStatus = typeof FactoryFindingStatus.Type;

export const FactoryFindingInput = Schema.Struct({
  file: TrimmedNonEmptyString,
  line: Schema.NullOr(PositiveInt),
  text: TrimmedNonEmptyString,
  severity: FactoryFindingSeverity,
});
export type FactoryFindingInput = typeof FactoryFindingInput.Type;

export const FactoryFinding = Schema.Struct({
  ...FactoryFindingInput.fields,
  number: PositiveInt,
  stageNumber: PositiveInt,
  /** Null for a finding about the whole stage. */
  taskNumber: Schema.NullOr(PositiveInt),
  status: FactoryFindingStatus,
});
export type FactoryFinding = typeof FactoryFinding.Type;

export const FactorySnapshot = Schema.Struct({
  factory: Factory,
  stages: Schema.Array(FactoryStage),
  tasks: Schema.Array(FactoryTask),
  attempts: Schema.Array(FactoryAttempt),
  findings: Schema.Array(FactoryFinding),
});
export type FactorySnapshot = typeof FactorySnapshot.Type;

export const FactoryUsageRole = Schema.Literals(["orchestrator", "worker", "tester", "reviewer"]);
export type FactoryUsageRole = typeof FactoryUsageRole.Type;

/** What one model used in one native session, for one attempt. */
export const FactoryUsageRow = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  /** Null for the orchestrator and for checks of a whole stage. */
  attempt: Schema.NullOr(PositiveInt),
  /** The model that answered, which can differ from the one that was asked for. */
  model: TrimmedNonEmptyString,
  /** Null when only a price is known. */
  tokens: Schema.NullOr(UsageTokenTotals),
  /** Not rounded. Zero when `costSource` is `unpriced`, which is not free. */
  amount: Schema.Number.check(Schema.isFinite()),
  currency: TrimmedNonEmptyString,
  costSource: UsageCostSource,
});
export type FactoryUsageRow = typeof FactoryUsageRow.Type;

export const FactoryUsageGap = Schema.Literals([
  /** The provider's history knows more, but the user has not allowed reading it. */
  "access_needed",
  /** Nothing says what some of the work cost. */
  "no_data",
  /** A reply was cut off, and the provider did not write down what it cost. */
  "interrupted",
]);
export type FactoryUsageGap = typeof FactoryUsageGap.Type;

/** What one thread used for the factory. Each amount comes from a single source and is absolute. */
export const FactoryThreadUsage = Schema.Struct({
  threadId: ThreadId,
  /** The factory's agent this thread works for: itself, or the one that delegated to it. */
  agentThreadId: ThreadId,
  role: FactoryUsageRole,
  taskNumber: Schema.NullOr(PositiveInt),
  stageNumber: Schema.NullOr(PositiveInt),
  /** Best first: the provider's history, the session's own total, or tokens of whole turns. */
  source: Schema.Literals(["history", "session", "turns"]),
  rows: Schema.Array(FactoryUsageRow),
  gap: Schema.NullOr(FactoryUsageGap),
  /** Everything up to here is counted. */
  readAt: IsoDateTime,
});
export type FactoryThreadUsage = typeof FactoryThreadUsage.Type;

export const FactoryCost = Schema.Struct({
  /** One amount per currency. */
  amounts: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.Number })),
  /** Some usage has no price or no record, so the amounts are the least it cost. */
  atLeast: Schema.Boolean,
  /** Some of it was worked out from a price list instead of being reported by the provider. */
  approximate: Schema.Boolean,
});
export type FactoryCost = typeof FactoryCost.Type;

/** The only place factory costs are added up, for the total and for any part of it. */
export function factoryCost(
  usage: ReadonlyArray<Pick<FactoryThreadUsage, "gap" | "rows">>,
): FactoryCost {
  const amounts = new Map<string, number>();
  let atLeast = false;
  let approximate = false;
  for (const { gap, rows } of usage) {
    if (gap !== null) atLeast = true;
    for (const { amount, costSource, currency } of rows) {
      if (costSource === "unpriced") atLeast = true;
      else amounts.set(currency, (amounts.get(currency) ?? 0) + amount);
      if (costSource === "modelPriced") approximate = true;
    }
  }
  return {
    amounts: [...amounts].map(([currency, amount]) => ({ currency, amount })),
    atLeast,
    approximate,
  };
}

/** Only dollars count towards the limit; other currencies and unknown costs cannot. */
export function isFactoryCostLimitReached(limitUsd: number | null, cost: FactoryCost): boolean {
  const spent = cost.amounts.find(({ currency }) => currency === "USD")?.amount ?? 0;
  return limitUsd !== null && spent >= limitUsd;
}

export const FactoryEventKind = Schema.Literals([
  "factory_created",
  "plan_saved",
  "settings_changed",
  "factory_started",
  "factory_paused",
  "factory_resumed",
  "factory_completed",
  "factory_cancelled",
  "factory_merged",
  "cost_limit_reached",
  "stage_added",
  "stage_started",
  "stage_check_started",
  "stage_failed",
  "stage_approval_needed",
  "stage_done",
  "task_added",
  "task_edited",
  "task_removed",
  "task_started",
  "task_test_started",
  "task_test_failed",
  "task_review_started",
  "task_review_rejected",
  "task_sent_back",
  "task_accepted",
  "task_merge_conflict",
  "task_attention",
  "task_stopped",
  "task_retried",
  "task_done",
  "finding_resolved",
  "question_passed_on",
]);
export type FactoryEventKind = typeof FactoryEventKind.Type;

export const FactoryEvent = Schema.Struct({
  sequence: PositiveInt,
  occurredAt: IsoDateTime,
  actor: FactoryActor,
  kind: FactoryEventKind,
  stageNumber: Schema.NullOr(PositiveInt),
  taskNumber: Schema.NullOr(PositiveInt),
  detail: Schema.NullOr(Schema.String),
});
export type FactoryEvent = typeof FactoryEvent.Type;

export const FactoryCreateInput = Schema.Struct({
  projectId: ProjectId,
  orchestratorThreadId: ThreadId,
  title: TrimmedNonEmptyString,
  goal: TrimmedNonEmptyString,
});
export type FactoryCreateInput = typeof FactoryCreateInput.Type;

const FactoryTaskFields = {
  title: TrimmedNonEmptyString,
  description: Schema.String,
  acceptanceCriteria: Schema.Array(TrimmedNonEmptyString),
  dependsOn: Schema.Array(PositiveInt),
  difficulty: FactoryDifficulty,
  needsHumanReview: Schema.Boolean,
};

export const FactoryPlanInput = Schema.Struct({
  stages: Schema.Array(
    Schema.Struct({
      title: TrimmedNonEmptyString,
      goal: Schema.String,
      tasks: Schema.Array(
        Schema.Struct({
          /** Reusing a number of the saved plan keeps the model the user chose on that card. */
          number: PositiveInt,
          ...FactoryTaskFields,
          orchestratorPick: Schema.NullOr(FactoryModelPick),
        }),
      ),
    }),
  ),
});
export type FactoryPlanInput = typeof FactoryPlanInput.Type;

export const FactoryStageInput = Schema.Struct({
  title: TrimmedNonEmptyString,
  goal: Schema.String,
});
export type FactoryStageInput = typeof FactoryStageInput.Type;

export const FactoryTaskInput = Schema.Struct({
  stageNumber: PositiveInt,
  ...FactoryTaskFields,
  cardModel: Schema.NullOr(ModelSelection),
  orchestratorPick: Schema.NullOr(FactoryModelPick),
});
export type FactoryTaskInput = typeof FactoryTaskInput.Type;

export const FactoryTaskPatch = Schema.Struct({
  title: Schema.optionalKey(FactoryTaskFields.title),
  description: Schema.optionalKey(FactoryTaskFields.description),
  acceptanceCriteria: Schema.optionalKey(FactoryTaskFields.acceptanceCriteria),
  dependsOn: Schema.optionalKey(FactoryTaskFields.dependsOn),
  difficulty: Schema.optionalKey(FactoryTaskFields.difficulty),
  needsHumanReview: Schema.optionalKey(FactoryTaskFields.needsHumanReview),
  cardModel: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  orchestratorPick: Schema.optionalKey(Schema.NullOr(FactoryModelPick)),
  stageNumber: Schema.optionalKey(PositiveInt),
  position: Schema.optionalKey(NonNegativeInt),
});
export type FactoryTaskPatch = typeof FactoryTaskPatch.Type;

export const FactorySettingsPatch = Schema.Struct({
  title: Schema.optionalKey(TrimmedNonEmptyString),
  autonomy: Schema.optionalKey(FactoryAutonomy),
  reviewMode: Schema.optionalKey(FactoryReviewMode),
  modelProfile: Schema.optionalKey(FactoryModelProfile),
  /** Replaces every rule. */
  modelRules: Schema.optionalKey(FactoryModelRules),
  checkerPicks: Schema.optionalKey(FactoryCheckerPicks),
  costLimitUsd: Schema.optionalKey(Schema.NullOr(FactoryCostLimitUsd)),
  maxParallelTasks: Schema.optionalKey(PositiveInt),
});
export type FactorySettingsPatch = typeof FactorySettingsPatch.Type;

/** What the user and the orchestrator can do to a factory. Some commands are the user's alone. */
export const FactoryCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("plan.save"), plan: FactoryPlanInput }),
  Schema.Struct({ type: Schema.Literal("settings.update"), patch: FactorySettingsPatch }),
  Schema.Struct({ type: Schema.Literal("factory.start") }),
  /** Running agents finish their turn unless they are told to stop. Resuming starts those again. */
  Schema.Struct({
    type: Schema.Literal("factory.pause"),
    stopRunning: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("factory.resume") }),
  Schema.Struct({ type: Schema.Literal("factory.cancel") }),
  Schema.Struct({ type: Schema.Literal("stage.add"), stage: FactoryStageInput }),
  /** Lets the next stage start after the last one passed. */
  Schema.Struct({ type: Schema.Literal("stage.approve") }),
  /** Checks a failed stage again as it is. */
  Schema.Struct({ type: Schema.Literal("stage.recheck"), stageNumber: PositiveInt }),
  Schema.Struct({ type: Schema.Literal("task.add"), task: FactoryTaskInput }),
  Schema.Struct({
    type: Schema.Literal("task.edit"),
    taskNumber: PositiveInt,
    patch: FactoryTaskPatch,
  }),
  /** Deletes a task that never ran and cancels one that did, which keeps its attempts. */
  Schema.Struct({ type: Schema.Literal("task.remove"), taskNumber: PositiveInt }),
  Schema.Struct({ type: Schema.Literal("task.stop"), taskNumber: PositiveInt }),
  /** Puts a task that needs a decision back in To do. */
  Schema.Struct({
    type: Schema.Literal("task.retry"),
    taskNumber: PositiveInt,
    model: Schema.optionalKey(ModelSelection),
    note: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  Schema.Struct({ type: Schema.Literal("task.accept"), taskNumber: PositiveInt }),
  Schema.Struct({
    type: Schema.Literal("task.sendBack"),
    taskNumber: PositiveInt,
    note: TrimmedNonEmptyString,
  }),
  Schema.Struct({ type: Schema.Literal("finding.dismiss"), findingNumber: PositiveInt }),
  Schema.Struct({
    type: Schema.Literal("finding.convert"),
    findingNumber: PositiveInt,
    difficulty: FactoryDifficulty,
  }),
  /** Leaves an agent's question to the user. */
  Schema.Struct({
    type: Schema.Literal("question.passOn"),
    requestId: RuntimeRequestId,
    proposal: TrimmedNonEmptyString,
  }),
]);
export type FactoryCommand = typeof FactoryCommand.Type;

export class FactoryNotFoundError extends Schema.TaggedError<FactoryNotFoundError>()(
  "FactoryNotFoundError",
  { factoryId: FactoryId },
) {
  override get message(): string {
    return `Factory ${this.factoryId} does not exist.`;
  }
}

const FACTORY_ACTION_MESSAGES = {
  factory_disabled: "AI Factory is turned off in Settings.",
  thread_has_factory: "This thread already runs a factory.",
  user_only: "Only the user can do this.",
  wrong_status: "The factory or stage is not in a state that allows this.",
  plan_empty: "The plan needs at least one stage, and every stage needs a task.",
  duplicate_task: "Two tasks have the same number.",
  stage_missing: "The stage does not exist.",
  stage_done: "The stage is already done.",
  task_missing: "The task does not exist.",
  task_started: "Only a task in To do can be edited.",
  task_not_ready: "The task cannot start yet.",
  dependency_missing: "The task depends on a task that does not exist.",
  dependency_later_stage: "A task cannot depend on a task of a later stage.",
  dependency_cycle: "The dependencies form a cycle.",
  criteria_missing: "The task has no acceptance criteria.",
  model_missing: "No model is chosen.",
  parallel_limit: "The number of parallel tasks is above the limit in Settings.",
  attempt_moved_on: "The attempt is no longer in this phase.",
  question_missing: "No agent of the factory waits for an answer to this question.",
  finding_missing: "The finding does not exist or is already resolved.",
} as const;

export const FactoryActionReason = Schema.Literals(
  Object.keys(FACTORY_ACTION_MESSAGES) as Array<keyof typeof FACTORY_ACTION_MESSAGES>,
);
export type FactoryActionReason = typeof FactoryActionReason.Type;

export class FactoryActionError extends Schema.TaggedError<FactoryActionError>()(
  "FactoryActionError",
  { reason: FactoryActionReason, taskNumbers: Schema.Array(PositiveInt) },
) {
  override get message(): string {
    const tasks = this.taskNumbers.map((number) => `#${number}`).join(", ");
    return `${FACTORY_ACTION_MESSAGES[this.reason]}${tasks === "" ? "" : ` (${tasks})`}`;
  }
}

/** The model an unstarted task gets, and who chose it: the card, then a rule, then the orchestrator. */
export function resolveFactoryTaskModel(
  factory: Pick<Factory, "modelRules">,
  task: Pick<FactoryTask, "cardModel" | "difficulty" | "orchestratorPick" | "retryModel">,
): {
  readonly selection: ModelSelection;
  readonly source: "previous_attempt" | "card" | "rule" | "orchestrator";
} | null {
  if (task.retryModel !== null) {
    return { selection: task.retryModel, source: "previous_attempt" };
  }
  if (task.cardModel !== null) return { selection: task.cardModel, source: "card" };
  const rule = factory.modelRules[task.difficulty];
  if (rule !== undefined) return { selection: rule, source: "rule" };
  return task.orchestratorPick === null
    ? null
    : { selection: task.orchestratorPick.selection, source: "orchestrator" };
}

/** The model that tests or reviews: the user's rule, then the orchestrator's pick. */
export function resolveFactoryCheckerModel(
  factory: Pick<Factory, "modelRules" | "checkerPicks">,
  role: "tester" | "reviewer",
): ModelSelection | null {
  return factory.modelRules[role] ?? factory.checkerPicks[role] ?? null;
}

export class FactoryModelUnavailableError extends Schema.TaggedError<FactoryModelUnavailableError>()(
  "FactoryModelUnavailableError",
  { model: Schema.String },
) {
  override get message(): string {
    return `${this.model} cannot be used in this project right now.`;
  }
}

/** Something only the user can move on. */
export type FactoryWaiting =
  | { readonly kind: "plan" }
  | { readonly kind: "stage_approval"; readonly stageNumber: number }
  | { readonly kind: "problem"; readonly detail: string }
  | { readonly kind: "cost_limit" }
  | {
      readonly kind: "request";
      readonly request: FactoryRequest;
      readonly stageNumber: number | null;
      readonly taskNumber: number | null;
    }
  | {
      readonly kind: "attention";
      readonly attention: FactoryAttention;
      readonly taskNumber: number;
    };

/** What waits for the user. A question the orchestrator has not passed on is still the orchestrator's. */
export function factoryWaiting({
  factory,
  stages,
  tasks,
  attempts,
}: Pick<
  FactorySnapshot,
  "factory" | "stages" | "tasks" | "attempts"
>): ReadonlyArray<FactoryWaiting> {
  if (factory.endedAt !== null) return [];
  const waiting: Array<FactoryWaiting> = [];
  const forUser = (request: FactoryRequest | null): request is FactoryRequest =>
    request !== null && (request.kind === "approval" || request.proposal !== null);
  for (const { request, taskNumber } of attempts) {
    if (forUser(request)) waiting.push({ kind: "request", request, stageNumber: null, taskNumber });
  }
  for (const { request, number } of stages) {
    if (forUser(request)) {
      waiting.push({ kind: "request", request, stageNumber: number, taskNumber: null });
    }
  }
  for (const { attention, number } of tasks) {
    if (attention?.audience === "user") {
      waiting.push({ kind: "attention", attention, taskNumber: number });
    }
  }
  if (factory.problem !== null) waiting.push({ kind: "problem", detail: factory.problem });
  if (factory.costLimitReached) waiting.push({ kind: "cost_limit" });
  if (factory.status === "planning" && tasks.length > 0) waiting.push({ kind: "plan" });
  if (factory.status === "awaiting_approval") {
    const last = stages.findLast(({ status }) => status === "done");
    if (last !== undefined) waiting.push({ kind: "stage_approval", stageNumber: last.number });
  }
  return waiting;
}

/** A factory in a list: enough for its row, without its tasks. */
export const FactorySummary = Schema.Struct({
  id: FactoryId,
  projectId: ProjectId,
  orchestratorThreadId: ThreadId,
  title: TrimmedNonEmptyString,
  status: FactoryStatus,
  createdAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  doneTasks: NonNegativeInt,
  totalTasks: NonNegativeInt,
  waiting: NonNegativeInt,
  cost: FactoryCost,
});
export type FactorySummary = typeof FactorySummary.Type;

export const FactoriesSubscribeInput = Schema.Struct({});

/** The factories that changed since the last frame, or all of them when `reset` is set. */
export const FactoriesUpdate = Schema.Struct({
  reset: Schema.Boolean,
  factories: Schema.Array(FactorySummary),
  removed: Schema.Array(FactoryId),
});
export type FactoriesUpdate = typeof FactoriesUpdate.Type;

/** Newest first. */
export function applyFactoriesUpdate(
  held: ReadonlyArray<FactorySummary>,
  update: FactoriesUpdate,
): ReadonlyArray<FactorySummary> {
  return [...replaced(update.reset ? [] : held, update.factories, ({ id }) => id)]
    .filter(({ id }) => !update.removed.includes(id))
    .sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1));
}

/** Why the plan cannot start as it is. */
export const FactoryStartProblem = Schema.Struct({
  reason: FactoryActionReason,
  taskNumbers: Schema.Array(PositiveInt),
});
export type FactoryStartProblem = typeof FactoryStartProblem.Type;

/** One factory with everything its board shows. */
export interface FactoryView extends FactorySnapshot {
  readonly usage: ReadonlyArray<FactoryThreadUsage>;
  /** Null when the plan can start, or already has. */
  readonly startProblem: FactoryStartProblem | null;
  /** Chosen models whose work a cost limit does not see, because nothing says what they cost. */
  readonly unpricedModels: ReadonlyArray<string>;
}

export const FactorySubscribeInput = Schema.Struct({ factoryId: FactoryId });

/** What changed since the last frame, or the whole factory when `reset` is set. */
export const FactoryViewUpdate = Schema.Struct({
  reset: Schema.Boolean,
  factory: Factory,
  startProblem: Schema.NullOr(FactoryStartProblem),
  unpricedModels: Schema.Array(Schema.String),
  stages: Schema.Array(FactoryStage),
  tasks: Schema.Array(FactoryTask),
  attempts: Schema.Array(FactoryAttempt),
  findings: Schema.Array(FactoryFinding),
  usage: Schema.Array(FactoryThreadUsage),
  /** A saved plan can have fewer stages than the one before it. */
  stageCount: NonNegativeInt,
  removedTasks: Schema.Array(PositiveInt),
});
export type FactoryViewUpdate = typeof FactoryViewUpdate.Type;

/** What identifies each entry of a factory's lists. */
const VIEW_KEYS = {
  stage: ({ number }: FactoryStage) => number,
  task: ({ number }: FactoryTask) => number,
  attempt: ({ taskNumber, ordinal }: FactoryAttempt) => `${taskNumber}/${ordinal}`,
  finding: ({ number }: FactoryFinding) => number,
  usage: ({ threadId }: FactoryThreadUsage) => threadId,
} as const;

/** The first frame when `held` is null, and otherwise only what differs from it. */
export function factoryViewUpdate(
  held: FactoryView | null,
  next: FactoryView,
  isSame: (a: unknown, b: unknown) => boolean,
): FactoryViewUpdate {
  const changed = <A>(
    before: ReadonlyArray<A> | undefined,
    after: ReadonlyArray<A>,
    key: (entry: A) => string | number,
  ) => {
    const known = new Map(before?.map((entry) => [key(entry), entry]));
    return after.filter((entry) => !isSame(known.get(key(entry)), entry));
  };
  const live = new Set(next.tasks.map(({ number }) => number));
  return {
    reset: held === null,
    factory: next.factory,
    startProblem: next.startProblem,
    unpricedModels: next.unpricedModels,
    stages: changed(held?.stages, next.stages, VIEW_KEYS.stage),
    tasks: changed(held?.tasks, next.tasks, VIEW_KEYS.task),
    attempts: changed(held?.attempts, next.attempts, VIEW_KEYS.attempt),
    findings: changed(held?.findings, next.findings, VIEW_KEYS.finding),
    usage: changed(held?.usage, next.usage, VIEW_KEYS.usage),
    stageCount: next.stages.length,
    removedTasks: (held?.tasks ?? [])
      .filter(({ number }) => !live.has(number))
      .map(({ number }) => number),
  };
}

export function applyFactoryViewUpdate(
  held: FactoryView | undefined,
  update: FactoryViewUpdate,
): FactoryView {
  const base = update.reset ? undefined : held;
  return {
    factory: update.factory,
    startProblem: update.startProblem,
    unpricedModels: update.unpricedModels,
    stages: replaced(base?.stages ?? [], update.stages, VIEW_KEYS.stage).slice(
      0,
      update.stageCount,
    ),
    tasks: replaced(base?.tasks ?? [], update.tasks, VIEW_KEYS.task).filter(
      ({ number }) => !update.removedTasks.includes(number),
    ),
    attempts: replaced(base?.attempts ?? [], update.attempts, VIEW_KEYS.attempt),
    findings: replaced(base?.findings ?? [], update.findings, VIEW_KEYS.finding),
    usage: replaced(base?.usage ?? [], update.usage, VIEW_KEYS.usage),
  };
}

/** `held` with `changed` in place of the entries of the same key, and new entries at the end. */
function replaced<A>(
  held: ReadonlyArray<A>,
  changed: ReadonlyArray<A>,
  key: (entry: A) => string | number,
): ReadonlyArray<A> {
  if (changed.length === 0) return held;
  const entries = new Map(held.map((entry) => [key(entry), entry]));
  for (const entry of changed) entries.set(key(entry), entry);
  return [...entries.values()];
}

/** A command of the user. The orchestrator sends its own through its tools. */
export const FactoryCommandInput = Schema.Struct({
  factoryId: FactoryId,
  command: FactoryCommand,
});
export type FactoryCommandInput = typeof FactoryCommandInput.Type;

export const FactoryTimelineInput = Schema.Struct({ factoryId: FactoryId });

/** Everything that happened first, then what happens next. Oldest first. */
export const FactoryTimelineUpdate = Schema.Array(FactoryEvent);
export type FactoryTimelineUpdate = typeof FactoryTimelineUpdate.Type;

export const FactoryMergeInput = Schema.Struct({ factoryId: FactoryId });
export type FactoryMergeInput = typeof FactoryMergeInput.Type;

const FACTORY_MERGE_MESSAGES = {
  nothing_to_merge: "The factory has finished nothing yet.",
  no_base_branch: "The project was on no branch when the factory started.",
  other_branch: "The project has another branch checked out.",
  merge_in_progress: "The project's checkout is in the middle of another merge.",
  conflict: "The result conflicts with what the branch has now.",
  unreadable: "The project's checkout could not be read.",
  refused: "Git refused the merge, usually because uncommitted changes touch the same files.",
} as const;

export const FactoryMergeProblem = Schema.Literals(
  Object.keys(FACTORY_MERGE_MESSAGES) as Array<keyof typeof FACTORY_MERGE_MESSAGES>,
);
export type FactoryMergeProblem = typeof FactoryMergeProblem.Type;

/** The merge did not happen, and the checkout is as it was. */
export class FactoryMergeError extends Schema.TaggedError<FactoryMergeError>()(
  "FactoryMergeError",
  {
    problem: FactoryMergeProblem,
    branch: Schema.NullOr(Schema.String),
    files: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return FACTORY_MERGE_MESSAGES[this.problem];
  }
}
