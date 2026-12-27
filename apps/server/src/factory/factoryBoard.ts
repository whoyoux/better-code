import {
  FactoryAttemptOutcome,
  FactoryAttemptPhase,
  FactoryAttention,
  FactoryAutonomy,
  FactoryColumn,
  type FactoryCost,
  FactoryDifficulty,
  type FactoryEvent,
  FactoryEventKind,
  FactoryFinding,
  FactoryModelProfile,
  FactoryRequest,
  FactoryReviewMode,
  type FactorySnapshot,
  FactoryStageStatus,
  FactoryStatus,
  type FactoryTask,
  type ModelSelection,
  ProviderInstanceId,
  ProviderOptionSelections,
  resolveFactoryCheckerModel,
  resolveFactoryTaskModel,
  ThreadId,
} from "@better-code/contracts";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { commandFactory } from "./factoryTransitions.ts";

/** Named as `orchestrator_capabilities` names it and as the factory tools take it. */
const Model = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  options: Schema.optionalKey(ProviderOptionSelections),
});
const OptionalModel = Schema.optionalKey(Model);

const Details = Schema.Struct({
  description: Schema.String,
  attempts: Schema.Array(
    Schema.Struct({
      model: Model,
      phase: FactoryAttemptPhase,
      outcome: Schema.NullOr(FactoryAttemptOutcome),
      workSummary: Schema.NullOr(Schema.String),
      note: Schema.NullOr(Schema.String),
      threadIds: Schema.Array(ThreadId),
    }),
  ),
});

/** What the orchestrator reads. A task it asks for by number comes with its description and attempts. */
export const FactoryBoard = Schema.Struct({
  title: Schema.String,
  goal: Schema.String,
  status: FactoryStatus,
  problem: Schema.NullOr(Schema.String),
  /** Why the user could not start the plan as it is. */
  cannotStart: Schema.optionalKey(Schema.String),
  autonomy: FactoryAutonomy,
  reviewMode: FactoryReviewMode,
  maxParallelTasks: Schema.Number,
  branch: Schema.NullOr(Schema.String),
  models: Schema.Struct({
    profile: FactoryModelProfile,
    userRules: Schema.Struct({
      easy: OptionalModel,
      medium: OptionalModel,
      hard: OptionalModel,
      tester: OptionalModel,
      reviewer: OptionalModel,
    }),
    tester: Schema.NullOr(Model),
    reviewer: Schema.NullOr(Model),
  }),
  cost: Schema.Struct({
    amounts: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.Number })),
    atLeast: Schema.Boolean,
    approximate: Schema.Boolean,
    limitUsd: Schema.NullOr(Schema.Number),
  }),
  stages: Schema.Array(
    Schema.Struct({
      number: Schema.Number,
      title: Schema.String,
      goal: Schema.String,
      status: FactoryStageStatus,
      problem: Schema.optionalKey(Schema.String),
      waitsFor: Schema.optionalKey(FactoryRequest),
      tasks: Schema.Array(
        Schema.Struct({
          number: Schema.Number,
          title: Schema.String,
          column: Schema.Literals([...FactoryColumn.literals, "cancelled"]),
          difficulty: FactoryDifficulty,
          acceptanceCriteria: Schema.Array(Schema.String),
          dependsOn: Schema.Array(Schema.Number),
          needsHumanReview: Schema.Boolean,
          model: Schema.NullOr(Model),
          modelChosenBy: Schema.optionalKey(
            Schema.Literals(["previous_attempt", "card", "rule", "orchestrator"]),
          ),
          attemptCount: Schema.Number,
          attention: Schema.optionalKey(FactoryAttention),
          waitsFor: Schema.optionalKey(FactoryRequest),
          details: Schema.optionalKey(Details),
        }),
      ),
    }),
  ),
  openFindings: Schema.Array(FactoryFinding.mapFields(({ status: _, ...fields }) => fields)),
  /** Only in a read, so a change of the user is not passed over in the answer to a decision. */
  userChanges: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        kind: FactoryEventKind,
        stageNumber: Schema.optionalKey(Schema.Number),
        taskNumber: Schema.optionalKey(Schema.Number),
        detail: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  cursor: Schema.optionalKey(Schema.Number),
});
export type FactoryBoard = typeof FactoryBoard.Type;

const RECENT_CHANGES = 20;

const modelOf = ({ instanceId, model, options }: ModelSelection): typeof Model.Type => ({
  providerInstanceId: instanceId,
  model,
  ...(options === undefined ? {} : { options }),
});
const optional = <Key extends string, A>(key: Key, value: A | null) =>
  (value === null ? {} : { [key]: value }) as { readonly [K in Key]?: A };

export function factoryBoard(input: {
  readonly snapshot: FactorySnapshot;
  readonly events: ReadonlyArray<FactoryEvent>;
  readonly cost: FactoryCost;
  /** Null when the board only answers a decision. `since` is the cursor of an earlier read. */
  readonly asked: { readonly since?: number; readonly tasks?: ReadonlyArray<number> } | null;
}): FactoryBoard {
  const { snapshot, events, asked } = input;
  const { factory } = snapshot;
  const checker = (role: "tester" | "reviewer") => {
    const selection = resolveFactoryCheckerModel(factory, role);
    return selection === null ? null : modelOf(selection);
  };
  const { easy, medium, hard, tester, reviewer } = factory.modelRules;
  const rule = (selection: ModelSelection | undefined) =>
    selection === undefined ? null : modelOf(selection);
  const start =
    factory.status === "planning"
      ? commandFactory(snapshot, [{ type: "factory.start" }], {
          actor: "user",
          at: factory.updatedAt,
          parallelLimit: factory.maxParallelTasks,
        })
      : undefined;

  const taskOf = (task: FactoryTask) => {
    const attempts = snapshot.attempts.filter(({ taskNumber }) => taskNumber === task.number);
    const open = attempts.find(({ phase }) => phase !== "ended");
    const chosen = resolveFactoryTaskModel(factory, task);
    // A started task runs on what it started with, whatever the rules say by now.
    const started = open ?? (task.column === "done" ? attempts.at(-1) : undefined);
    return {
      number: task.number,
      title: task.title,
      column: task.cancelled ? ("cancelled" as const) : task.column,
      difficulty: task.difficulty,
      acceptanceCriteria: task.acceptanceCriteria,
      dependsOn: task.dependsOn,
      needsHumanReview: task.needsHumanReview,
      ...(started !== undefined
        ? { model: modelOf(started.model) }
        : chosen === null
          ? { model: null }
          : { model: modelOf(chosen.selection), modelChosenBy: chosen.source }),
      attemptCount: attempts.length,
      ...optional("attention", task.attention),
      ...optional("waitsFor", open?.request ?? null),
      ...(asked?.tasks?.includes(task.number) === true
        ? {
            details: {
              description: task.description,
              attempts: attempts.map((attempt) => ({
                model: modelOf(attempt.model),
                phase: attempt.phase,
                outcome: attempt.outcome,
                workSummary: attempt.workSummary,
                note: attempt.note,
                threadIds: [
                  attempt.workerThreadId,
                  attempt.testerThreadId,
                  attempt.reviewerThreadId,
                ].filter((threadId) => threadId !== null),
              })),
            },
          }
        : {}),
    };
  };

  const since = asked?.since;
  const byUser = events.filter(
    ({ actor, sequence }) => actor === "user" && sequence > (since ?? 0),
  );
  return {
    title: factory.title,
    goal: factory.goal,
    status: factory.status,
    problem: factory.problem,
    ...(start !== undefined && Result.isFailure(start)
      ? { cannotStart: start.failure.message }
      : {}),
    autonomy: factory.autonomy,
    reviewMode: factory.reviewMode,
    maxParallelTasks: factory.maxParallelTasks,
    branch: factory.workspace?.branch ?? null,
    models: {
      profile: factory.modelProfile,
      userRules: {
        ...optional("easy", rule(easy)),
        ...optional("medium", rule(medium)),
        ...optional("hard", rule(hard)),
        ...optional("tester", rule(tester)),
        ...optional("reviewer", rule(reviewer)),
      },
      tester: checker("tester"),
      reviewer: checker("reviewer"),
    },
    cost: { ...input.cost, limitUsd: factory.costLimitUsd },
    stages: snapshot.stages.map((stage) => ({
      number: stage.number,
      title: stage.title,
      goal: stage.goal,
      status: stage.status,
      ...optional("problem", stage.problem),
      ...optional("waitsFor", stage.request),
      tasks: snapshot.tasks
        .filter(({ stageNumber }) => stageNumber === stage.number)
        .toSorted((a, b) => a.position - b.position)
        .map(taskOf),
    })),
    openFindings: snapshot.findings
      .filter(({ status }) => status === "open")
      .map(({ status: _, ...finding }) => finding),
    ...(asked === null
      ? {}
      : {
          userChanges: (since === undefined ? byUser.slice(-RECENT_CHANGES) : byUser).map(
            (event) => ({
              kind: event.kind,
              ...optional("stageNumber", event.stageNumber),
              ...optional("taskNumber", event.taskNumber),
              ...optional("detail", event.detail),
            }),
          ),
          cursor: events.at(-1)?.sequence ?? 0,
        }),
  };
}
