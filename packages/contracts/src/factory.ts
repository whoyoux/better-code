import * as Schema from "effect/Schema";

import {
  FactoryId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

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

export const Factory = Schema.Struct({
  id: FactoryId,
  projectId: ProjectId,
  orchestratorThreadId: ThreadId,
  title: TrimmedNonEmptyString,
  goal: TrimmedNonEmptyString,
  status: FactoryStatus,
  autonomy: FactoryAutonomy,
  reviewMode: FactoryReviewMode,
  modelProfile: FactoryModelProfile,
  modelRules: FactoryModelRules,
  checkerPicks: FactoryCheckerPicks,
  costLimitUsd: Schema.NullOr(FactoryCostLimitUsd),
  maxParallelTasks: PositiveInt,
  /** Task numbers are never reused once a factory runs. */
  nextTaskNumber: PositiveInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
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
  testerThreadId: Schema.NullOr(ThreadId),
  reviewerThreadId: Schema.NullOr(ThreadId),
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
  /** No model is chosen for the next attempt. */
  "model_needed",
  /** Two attempts failed and no stronger model may be taken without asking. */
  "stronger_model_needed",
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
  "stopped",
]);
export type FactoryAttemptOutcome = typeof FactoryAttemptOutcome.Type;

export const FactoryAttempt = Schema.Struct({
  taskNumber: PositiveInt,
  ordinal: PositiveInt,
  model: ModelSelection,
  phase: FactoryAttemptPhase,
  outcome: Schema.NullOr(FactoryAttemptOutcome),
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

export const FactoryEventKind = Schema.Literals([
  "factory_created",
  "plan_saved",
  "settings_changed",
  "factory_started",
  "factory_paused",
  "factory_resumed",
  "factory_completed",
  "factory_cancelled",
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
  Schema.Struct({ type: Schema.Literal("factory.pause") }),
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
