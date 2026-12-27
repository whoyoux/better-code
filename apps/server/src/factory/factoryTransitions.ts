import {
  type Factory,
  FactoryActionError,
  type FactoryActionReason,
  type FactoryActor,
  type FactoryAttempt,
  type FactoryAttemptOutcome,
  type FactoryAttention,
  type FactoryCommand,
  type FactoryDifficulty,
  type FactoryEvent,
  type FactoryEventKind,
  type FactoryFinding,
  type FactoryFindingInput,
  type FactoryPlanInput,
  type FactoryRequest,
  type FactorySettingsPatch,
  type FactorySnapshot,
  type FactoryStage,
  type FactoryTask,
  type FactoryTaskInput,
  type FactoryTaskPatch,
  type FactoryWorkspace,
  type ModelSelection,
  resolveFactoryCheckerModel,
  resolveFactoryTaskModel,
  type ThreadId,
} from "@better-code/contracts";
import * as Equal from "effect/Equal";
import * as Result from "effect/Result";

/** What the server learned while running tasks. Never accepted from a client or an agent. */
export type FactoryReport =
  | { readonly type: "factory.workspace"; readonly workspace: FactoryWorkspace }
  /** The factory cannot go on at all. */
  | { readonly type: "factory.failed"; readonly detail: string }
  /** Whether what the factory cost so far is at the user's limit. */
  | { readonly type: "factory.costLimit"; readonly reached: boolean }
  /** The user merged the result into the base branch. */
  | { readonly type: "factory.merged" }
  /** What a thread the factory started waits for now, itself or through a subagent. */
  | {
      readonly type: "thread.request";
      readonly threadId: ThreadId;
      readonly request: Omit<FactoryRequest, "proposal"> | null;
    }
  | { readonly type: "task.start"; readonly taskNumber: number }
  | {
      readonly type: "attempt.thread";
      readonly taskNumber: number;
      readonly ordinal: number;
      readonly role: "worker" | "tester" | "reviewer";
      readonly threadId: ThreadId;
    }
  | {
      readonly type: "attempt.worked";
      readonly taskNumber: number;
      readonly ordinal: number;
      readonly summary: string;
      readonly result: { readonly commitSha: string } | { readonly conflict: string };
    }
  | {
      readonly type: "attempt.needsHelp";
      readonly taskNumber: number;
      readonly ordinal: number;
      readonly detail: string;
    }
  /** Someone stopped the agent in its own thread. */
  | { readonly type: "attempt.stopped"; readonly taskNumber: number; readonly ordinal: number }
  | {
      readonly type: "attempt.tested";
      readonly taskNumber: number;
      readonly ordinal: number;
      readonly passed: boolean;
      readonly summary: string;
    }
  | ({
      readonly type: "attempt.reviewed";
      readonly taskNumber: number;
      readonly ordinal: number;
    } & ReviewVerdict)
  | {
      readonly type: "attempt.merged";
      readonly taskNumber: number;
      readonly ordinal: number;
      readonly result: { readonly headCommit: string } | { readonly conflict: string };
    }
  | {
      readonly type: "attempt.runFailed";
      readonly taskNumber: number;
      readonly ordinal: number;
      readonly detail: string;
    }
  | {
      readonly type: "stage.thread";
      readonly stageNumber: number;
      readonly check: number;
      readonly role: "tester" | "reviewer";
      readonly threadId: ThreadId;
    }
  | {
      readonly type: "stage.runFailed";
      readonly stageNumber: number;
      readonly check: number;
      readonly detail: string;
    }
  | {
      readonly type: "stage.checked";
      readonly stageNumber: number;
      readonly check: number;
      readonly passed: boolean;
      readonly summary: string;
    }
  | ({
      readonly type: "stage.reviewed";
      readonly stageNumber: number;
      readonly check: number;
    } & ReviewVerdict);

interface ReviewVerdict {
  readonly summary: string;
  readonly findings: ReadonlyArray<FactoryFindingInput>;
  /** Earlier findings the reviewer saw fixed. A blocking one it leaves out still blocks. */
  readonly fixedFindings: ReadonlyArray<number>;
}

export type NewFactoryEvent = Omit<FactoryEvent, "sequence">;
type Outcome = Result.Result<void, FactoryActionError>;

const USER_COMMANDS: ReadonlySet<FactoryCommand["type"]> = new Set([
  "factory.start",
  "factory.resume",
  "factory.cancel",
  "stage.approve",
  "task.accept",
  "task.sendBack",
]);
const USER_SETTINGS = ["autonomy", "reviewMode", "costLimitUsd"] as const satisfies ReadonlyArray<
  keyof FactorySettingsPatch
>;
const DIFFICULTIES: ReadonlyArray<FactoryDifficulty> = ["easy", "medium", "hard"];
const FAILURES_BEFORE_STRONGER_MODEL = 2;
const FAILURES_BEFORE_ORCHESTRATOR = 4;
/** Lower, as a reviewer always finds something more, and only a decision ends that. */
const REVIEWS_BEFORE_ORCHESTRATOR = 2;
/** Ends the spending on a task that neither its agents nor the orchestrator get done. */
const FAILURES_BEFORE_USER = 6;

const refuse = (reason: FactoryActionReason, ...taskNumbers: ReadonlyArray<number>) =>
  Result.fail(new FactoryActionError({ reason, taskNumbers }));

/** A function whose `yield*` leaves it with the first refusal. */
const step =
  <Args extends ReadonlyArray<unknown>, A>(
    body: (...args: Args) => Generator<Result.Result<unknown, FactoryActionError>, A, never>,
  ) =>
  (...args: Args): Result.Result<A, FactoryActionError> =>
    Result.gen(() => body(...args));

const isLive = (task: FactoryTask) => !task.cancelled;
const isOpen = (attempt: FactoryAttempt) => attempt.phase !== "ended";

/** One change being worked out. It is thrown away when a step refuses. */
class Draft {
  readonly events: Array<NewFactoryEvent> = [];
  snapshot: FactorySnapshot;
  readonly actor: FactoryActor;
  readonly at: string;
  readonly parallelLimit: number;

  constructor(snapshot: FactorySnapshot, context: TransitionContext) {
    this.snapshot = snapshot;
    this.actor = context.actor;
    this.at = context.at;
    this.parallelLimit = context.parallelLimit;
  }

  get factory() {
    return this.snapshot.factory;
  }
  log(
    kind: FactoryEventKind,
    about: {
      readonly stage?: number | undefined;
      readonly task?: number | undefined;
      readonly detail?: string | null | undefined;
    } = {},
  ) {
    this.events.push({
      occurredAt: this.at,
      actor: this.actor,
      kind,
      stageNumber: about.stage ?? null,
      taskNumber: about.task ?? null,
      detail: about.detail ?? null,
    });
  }
  setFactory(patch: Partial<Factory>) {
    this.snapshot = { ...this.snapshot, factory: { ...this.factory, ...patch } };
  }
  setStage(number: number, patch: Partial<FactoryStage>) {
    this.snapshot = {
      ...this.snapshot,
      stages: this.snapshot.stages.map((stage) =>
        stage.number === number ? { ...stage, ...patch } : stage,
      ),
    };
  }
  setTask(number: number, patch: Partial<FactoryTask>) {
    this.snapshot = {
      ...this.snapshot,
      tasks: this.snapshot.tasks.map((task) =>
        task.number === number ? { ...task, ...patch } : task,
      ),
    };
  }
  setAttempt(attempt: FactoryAttempt, patch: Partial<FactoryAttempt>) {
    this.snapshot = {
      ...this.snapshot,
      attempts: this.snapshot.attempts.map((other) =>
        other.taskNumber === attempt.taskNumber && other.ordinal === attempt.ordinal
          ? { ...other, ...patch }
          : other,
      ),
    };
  }
  setFindings(update: (finding: FactoryFinding) => FactoryFinding) {
    this.snapshot = { ...this.snapshot, findings: this.snapshot.findings.map(update) };
  }

  stage(number: number): Result.Result<FactoryStage, FactoryActionError> {
    const stage = this.snapshot.stages.find((stage) => stage.number === number);
    return stage === undefined ? refuse("stage_missing") : Result.succeed(stage);
  }
  task(number: number): Result.Result<FactoryTask, FactoryActionError> {
    const task = this.snapshot.tasks.find((task) => task.number === number && isLive(task));
    return task === undefined ? refuse("task_missing", number) : Result.succeed(task);
  }
  attemptsOf(taskNumber: number) {
    return this.snapshot.attempts.filter((attempt) => attempt.taskNumber === taskNumber);
  }
  openAttempt(taskNumber: number) {
    return this.attemptsOf(taskNumber).find(isOpen);
  }
  /** The attempt a report is about, unless it has moved past that phase. */
  attemptIn(
    report: { readonly taskNumber: number; readonly ordinal: number },
    ...phases: ReadonlyArray<FactoryAttempt["phase"]>
  ): Result.Result<FactoryAttempt, FactoryActionError> {
    const attempt = this.openAttempt(report.taskNumber);
    return attempt?.ordinal === report.ordinal && phases.includes(attempt.phase)
      ? Result.succeed(attempt)
      : refuse("attempt_moved_on", report.taskNumber);
  }
}

export interface TransitionContext {
  readonly actor: FactoryActor;
  readonly at: string;
  /** The user's ceiling on parallel tasks, from the server settings. */
  readonly parallelLimit: number;
}

export interface Transition {
  readonly snapshot: FactorySnapshot;
  readonly events: ReadonlyArray<NewFactoryEvent>;
}

const byPosition = (a: FactoryTask, b: FactoryTask) => a.position - b.position;

/** Tasks to start now, in board order, no more than there is room for. */
export function readyFactoryTasks(
  snapshot: FactorySnapshot,
  parallelLimit: number,
): ReadonlyArray<FactoryTask> {
  if (snapshot.factory.status !== "running" || snapshot.factory.costLimitReached) return [];
  const stage = snapshot.stages.find((stage) => stage.status === "active");
  if (stage === undefined) return [];
  // A task waiting for the user's look runs nothing, so it holds no place.
  const busy = snapshot.attempts.filter(
    (attempt) => isOpen(attempt) && attempt.phase !== "awaiting_human",
  ).length;
  const room = Math.min(snapshot.factory.maxParallelTasks, parallelLimit) - busy;
  const done = new Set(
    snapshot.tasks.filter((task) => task.column === "done").map((task) => task.number),
  );
  return snapshot.tasks
    .filter(
      (task) =>
        isLive(task) &&
        task.stageNumber === stage.number &&
        task.column === "todo" &&
        task.attention === null &&
        task.dependsOn.every((number) => done.has(number)),
    )
    .toSorted(byPosition)
    .slice(0, Math.max(0, room));
}

function checkDependencies(tasks: ReadonlyArray<FactoryTask>): Outcome {
  const live = new Map(tasks.filter(isLive).map((task) => [task.number, task] as const));
  for (const task of live.values()) {
    for (const number of task.dependsOn) {
      const needed = live.get(number);
      if (needed === undefined) return refuse("dependency_missing", task.number, number);
      if (needed.stageNumber > task.stageNumber) {
        return refuse("dependency_later_stage", task.number, number);
      }
    }
  }
  const cleared = new Set<number>();
  let left = [...live.values()];
  while (left.length > 0) {
    const blocked = left.filter((task) => !task.dependsOn.every((number) => cleared.has(number)));
    if (blocked.length === left.length) {
      return refuse("dependency_cycle", ...blocked.map((task) => task.number));
    }
    for (const task of left) if (!blocked.includes(task)) cleared.add(task.number);
    left = blocked;
  }
  return Result.void;
}

function requireOpen(draft: Draft): Outcome {
  const { status } = draft.factory;
  return status === "completed" || status === "cancelled" ? refuse("wrong_status") : Result.void;
}

const newStage = (number: number, title: string, goal: string): FactoryStage => ({
  number,
  title,
  goal,
  status: "pending",
  problem: null,
  check: 0,
  checkSummary: null,
  testerThreadId: null,
  reviewerThreadId: null,
  request: null,
  baseCommit: null,
});

const newTask = (
  fields: Omit<FactoryTask, "retryModel" | "retryNote" | "column" | "attention" | "cancelled">,
): FactoryTask => ({
  ...fields,
  dependsOn: [...new Set(fields.dependsOn)],
  retryModel: null,
  retryNote: null,
  column: "todo",
  attention: null,
  cancelled: false,
});

const savePlan = step(function* (draft: Draft, plan: FactoryPlanInput) {
  if (draft.factory.status !== "planning") return yield* refuse("wrong_status");
  const numbers = plan.stages.flatMap((stage) => stage.tasks.map((task) => task.number));
  const repeated = numbers.filter((number, index) => numbers.indexOf(number) !== index);
  if (repeated.length > 0) return yield* refuse("duplicate_task", ...new Set(repeated));
  const saved = new Map(draft.snapshot.tasks.map((task) => [task.number, task] as const));
  const tasks = plan.stages.flatMap((stage, index) =>
    stage.tasks.map((task, position) =>
      newTask({
        ...task,
        stageNumber: index + 1,
        position,
        cardModel: saved.get(task.number)?.cardModel ?? null,
      }),
    ),
  );
  yield* checkDependencies(tasks);
  draft.snapshot = {
    ...draft.snapshot,
    stages: plan.stages.map((stage, index) => newStage(index + 1, stage.title, stage.goal)),
    tasks,
  };
  draft.setFactory({ nextTaskNumber: Math.max(0, ...numbers) + 1 });
  draft.log("plan_saved");
});

function requireCheckers(factory: Factory): Outcome {
  const missing =
    resolveFactoryCheckerModel(factory, "tester") === null ||
    (factory.reviewMode !== "off" && resolveFactoryCheckerModel(factory, "reviewer") === null);
  return missing ? refuse("model_missing") : Result.void;
}

const updateSettings = step(function* (draft: Draft, patch: FactorySettingsPatch) {
  yield* requireOpen(draft);
  if (draft.actor !== "user" && USER_SETTINGS.some((key) => patch[key] !== undefined)) {
    return yield* refuse("user_only");
  }
  if ((patch.maxParallelTasks ?? 0) > draft.parallelLimit) return yield* refuse("parallel_limit");
  draft.setFactory(patch);
  if (draft.factory.status !== "planning") yield* requireCheckers(draft.factory);
  for (const task of draft.snapshot.tasks) clearModelNeed(draft, task.number);
  draft.log("settings_changed", { detail: Object.keys(patch).join(", ") });
});

/** A waiting task stuck for want of a model goes on once something gives it one. */
function clearModelNeed(draft: Draft, number: number) {
  const task = draft.snapshot.tasks.find((task) => task.number === number);
  if (task?.column !== "todo" || task.attention?.kind !== "model_needed") return;
  if (resolveFactoryTaskModel(draft.factory, task) !== null) {
    draft.setTask(number, { attention: null });
  }
}

const start = step(function* (draft: Draft) {
  const { factory, stages, tasks } = draft.snapshot;
  if (factory.status !== "planning") return yield* refuse("wrong_status");
  if (
    stages.length === 0 ||
    stages.some((stage) => !tasks.some((task) => task.stageNumber === stage.number))
  ) {
    return yield* refuse("plan_empty");
  }
  const vague = tasks.filter((task) => task.acceptanceCriteria.length === 0);
  if (vague.length > 0) {
    return yield* refuse("criteria_missing", ...vague.map((task) => task.number));
  }
  const unassigned = tasks.filter((task) => resolveFactoryTaskModel(factory, task) === null);
  if (unassigned.length > 0) {
    return yield* refuse("model_missing", ...unassigned.map((task) => task.number));
  }
  yield* requireCheckers(factory);
  draft.setFactory({ status: "running" });
  draft.log("factory_started");
  startNextStage(draft);
});

function startNextStage(draft: Draft) {
  const next = draft.snapshot.stages.find((stage) => stage.status === "pending");
  if (next === undefined) {
    draft.setFactory({ status: "completed", endedAt: draft.at });
    draft.log("factory_completed");
    return;
  }
  draft.setStage(next.number, {
    status: "active",
    baseCommit: draft.factory.workspace?.headCommit ?? null,
  });
  draft.log("stage_started", { stage: next.number });
  settleStage(draft);
}

/** Moves the active stage on once none of its tasks is left to do. */
function settleStage(draft: Draft) {
  const stage = draft.snapshot.stages.find((stage) => stage.status === "active");
  if (stage === undefined || stage.problem !== null) return;
  const tasks = draft.snapshot.tasks.filter(
    (task) => isLive(task) && task.stageNumber === stage.number,
  );
  if (tasks.some((task) => task.column !== "done")) return;
  if (tasks.length === 0) finishStage(draft, stage.number);
  else beginStageCheck(draft, stage);
}

function beginStageCheck(draft: Draft, stage: FactoryStage) {
  draft.setStage(stage.number, {
    status: "checking",
    problem: null,
    check: stage.check + 1,
    checkSummary: null,
    testerThreadId: null,
    reviewerThreadId: null,
    request: null,
  });
  draft.log("stage_check_started", { stage: stage.number });
}

function finishStage(draft: Draft, number: number) {
  draft.setStage(number, { status: "done", problem: null, request: null });
  draft.log("stage_done", { stage: number });
  const more = draft.snapshot.stages.some((stage) => stage.status === "pending");
  if (more && draft.factory.autonomy === "stop_after_stage") {
    draft.setFactory({ status: "awaiting_approval" });
    draft.log("stage_approval_needed", { stage: number });
    return;
  }
  startNextStage(draft);
}

function failStage(draft: Draft, number: number, problem: string) {
  draft.setStage(number, { status: "active", problem, request: null });
  draft.log("stage_failed", { stage: number, detail: problem });
}

/** A stage that takes one more task is worked on again, whatever its check would have said. */
const reopenStage = step(function* (draft: Draft, number: number) {
  const stage = yield* draft.stage(number);
  if (stage.status === "done") return yield* refuse("stage_done");
  if (stage.status !== "pending") {
    draft.setStage(number, { status: "active", problem: null, request: null });
  }
});

const addTask = step(function* (draft: Draft, input: FactoryTaskInput) {
  yield* requireOpen(draft);
  if (draft.actor === "orchestrator" && input.cardModel !== null) return yield* refuse("user_only");
  if (input.acceptanceCriteria.length === 0 && draft.factory.status !== "planning") {
    return yield* refuse("criteria_missing");
  }
  yield* reopenStage(draft, input.stageNumber);
  const number = draft.factory.nextTaskNumber;
  const position =
    Math.max(
      -1,
      ...draft.snapshot.tasks
        .filter((task) => task.stageNumber === input.stageNumber)
        .map((task) => task.position),
    ) + 1;
  const tasks = [...draft.snapshot.tasks, newTask({ ...input, number, position })];
  yield* checkDependencies(tasks);
  draft.snapshot = { ...draft.snapshot, tasks };
  draft.setFactory({ nextTaskNumber: number + 1 });
  draft.log("task_added", { stage: input.stageNumber, task: number });
});

const editTask = step(function* (
  draft: Draft,
  number: number,
  { position, ...patch }: FactoryTaskPatch,
) {
  yield* requireOpen(draft);
  const task = yield* draft.task(number);
  if (draft.actor === "orchestrator" && patch.cardModel !== undefined) {
    return yield* refuse("user_only");
  }
  if (task.column === "done" || draft.openAttempt(number) !== undefined) {
    return yield* refuse("task_started", number);
  }
  if (patch.acceptanceCriteria?.length === 0 && draft.factory.status !== "planning") {
    return yield* refuse("criteria_missing", number);
  }
  const stageNumber = patch.stageNumber ?? task.stageNumber;
  const moved = stageNumber !== task.stageNumber;
  if (moved) yield* reopenStage(draft, stageNumber);
  const remodelled =
    patch.cardModel !== undefined ||
    patch.difficulty !== undefined ||
    patch.orchestratorPick !== undefined;
  draft.setTask(number, {
    ...patch,
    ...(patch.dependsOn === undefined ? {} : { dependsOn: [...new Set(patch.dependsOn)] }),
    ...(remodelled ? { retryModel: null } : {}),
  });
  yield* checkDependencies(draft.snapshot.tasks);
  if (moved || position !== undefined) {
    const others = draft.snapshot.tasks
      .filter((other) => other.stageNumber === stageNumber && other.number !== number)
      .toSorted(byPosition)
      .map((other) => other.number);
    others.splice(position ?? others.length, 0, number);
    for (const [index, other] of others.entries()) draft.setTask(other, { position: index });
  }
  clearModelNeed(draft, number);
  draft.log("task_edited", { stage: stageNumber, task: number });
  settleStage(draft);
});

function endAttempt(
  draft: Draft,
  attempt: FactoryAttempt,
  outcome: FactoryAttemptOutcome,
  note: string | null = attempt.note,
) {
  draft.setAttempt(attempt, { phase: "ended", outcome, note, request: null, endedAt: draft.at });
}

const removeTask = step(function* (draft: Draft, number: number) {
  yield* requireOpen(draft);
  const task = yield* draft.task(number);
  if (task.column === "done") return yield* refuse("task_started", number);
  const attempt = draft.openAttempt(number);
  if (attempt !== undefined) endAttempt(draft, attempt, "stopped");
  if (draft.attemptsOf(number).length > 0) {
    draft.setTask(number, { cancelled: true, attention: null });
    draft.setFindings((finding) =>
      finding.taskNumber === number && finding.status === "open"
        ? { ...finding, status: "dismissed" }
        : finding,
    );
  } else {
    draft.snapshot = {
      ...draft.snapshot,
      tasks: draft.snapshot.tasks.filter((other) => other.number !== number),
    };
  }
  for (const other of draft.snapshot.tasks) {
    if (other.dependsOn.includes(number)) {
      draft.setTask(other.number, { dependsOn: other.dependsOn.filter((dep) => dep !== number) });
    }
  }
  draft.log("task_removed", { stage: task.stageNumber, task: number, detail: task.title });
  settleStage(draft);
});

function beginAttempt(
  draft: Draft,
  task: FactoryTask,
  model: ModelSelection,
  instructions: string | null,
) {
  const attempt: FactoryAttempt = {
    taskNumber: task.number,
    ordinal: draft.attemptsOf(task.number).length + 1,
    model,
    phase: "working",
    outcome: null,
    instructions,
    workSummary: null,
    commitSha: null,
    request: null,
    testSummary: null,
    note: null,
    workerThreadId: null,
    testerThreadId: null,
    reviewerThreadId: null,
    startedAt: draft.at,
    endedAt: null,
  };
  draft.snapshot = { ...draft.snapshot, attempts: [...draft.snapshot.attempts, attempt] };
  draft.setTask(task.number, {
    column: "in_progress",
    attention: null,
    retryModel: null,
    retryNote: null,
  });
  draft.log("task_started", { stage: task.stageNumber, task: task.number, detail: model.model });
}

function needAttention(draft: Draft, task: FactoryTask, attention: FactoryAttention) {
  draft.setTask(task.number, { attention });
  draft.log("task_attention", {
    stage: task.stageNumber,
    task: task.number,
    detail: attention.kind,
  });
}

/** The rule of the next level up that names another model. Undefined when that level has no rule. */
function strongerModel(
  draft: Draft,
  task: FactoryTask,
  current: ModelSelection,
): ModelSelection | null | undefined {
  if (task.cardModel !== null) return null;
  const above = DIFFICULTIES.slice(DIFFICULTIES.indexOf(task.difficulty) + 1);
  for (const level of above) {
    const rule = draft.factory.modelRules[level];
    if (rule === undefined || !Equal.equals(rule, current)) return rule;
  }
  return null;
}

/** Ends an attempt that has to be done again, and starts the next one or asks what to do. */
const redo = step(function* (
  draft: Draft,
  attempt: FactoryAttempt,
  outcome: "test_failed" | "review_rejected" | "human_rejected" | "merge_conflict",
  note: string,
) {
  const task = yield* draft.task(attempt.taskNumber);
  const previous = draft.attemptsOf(task.number).at(-2)?.outcome;
  endAttempt(draft, attempt, outcome, note);
  draft.setTask(task.number, {
    column: "in_progress",
    retryModel: attempt.model,
    retryNote: note,
  });
  if (outcome === "human_rejected") {
    return beginAttempt(draft, task, attempt.model, note);
  }
  if (outcome === "merge_conflict") {
    if (previous !== "merge_conflict") return beginAttempt(draft, task, attempt.model, note);
    return needAttention(draft, task, {
      kind: "merge_conflict",
      audience: "orchestrator",
      detail: note,
    });
  }
  const countOf = (counted: FactoryAttemptOutcome) =>
    draft.attemptsOf(task.number).filter(({ outcome }) => outcome === counted).length;
  const reviews = countOf("review_rejected");
  const failures = reviews + countOf("test_failed");
  if (
    failures >= FAILURES_BEFORE_ORCHESTRATOR ||
    (outcome === "review_rejected" && reviews >= REVIEWS_BEFORE_ORCHESTRATOR)
  ) {
    return needAttention(draft, task, {
      kind: "attempts_exhausted",
      audience: failures < FAILURES_BEFORE_USER ? "orchestrator" : "user",
      detail: note,
    });
  }
  if (failures < FAILURES_BEFORE_STRONGER_MODEL) {
    return beginAttempt(draft, task, attempt.model, note);
  }
  const stronger = strongerModel(draft, task, attempt.model);
  if (stronger === undefined && failures === FAILURES_BEFORE_STRONGER_MODEL) {
    return needAttention(draft, task, {
      kind: "stronger_model_needed",
      audience: "orchestrator",
      detail: note,
    });
  }
  // With nothing stronger to take, the reasons it was sent back are what the next attempt gains.
  beginAttempt(draft, task, stronger ?? attempt.model, note);
});

const stopTask = step(function* (draft: Draft, number: number) {
  yield* requireOpen(draft);
  const task = yield* draft.task(number);
  const attempt = draft.openAttempt(number);
  if (attempt === undefined) return yield* refuse("attempt_moved_on", number);
  endAttempt(draft, attempt, "stopped");
  draft.setTask(number, {
    column: "todo",
    retryModel: attempt.model,
    retryNote: attempt.instructions,
    attention: {
      kind: "stopped",
      audience: draft.actor === "orchestrator" ? "orchestrator" : "user",
      detail: null,
    },
  });
  draft.log("task_stopped", { stage: task.stageNumber, task: number });
});

const retryTask = step(function* (
  draft: Draft,
  number: number,
  { model, note }: { readonly model?: ModelSelection; readonly note?: string },
) {
  yield* requireOpen(draft);
  const task = yield* draft.task(number);
  if (task.attention === null || draft.openAttempt(number) !== undefined) {
    return yield* refuse("task_not_ready", number);
  }
  const byUser = draft.actor === "user";
  if (
    !byUser &&
    (task.attention.audience === "user" || (model !== undefined && task.cardModel !== null))
  ) {
    return yield* refuse("user_only", number);
  }
  const next: FactoryTask = {
    ...task,
    column: "todo",
    attention: null,
    retryNote:
      task.retryNote === null || note === undefined
        ? (note ?? task.retryNote)
        : `${task.retryNote}\n\n${note}`,
    ...(model === undefined
      ? {}
      : byUser
        ? { cardModel: model, retryModel: null }
        : { retryModel: model }),
  };
  if (resolveFactoryTaskModel(draft.factory, next) === null) {
    return yield* refuse("model_missing", number);
  }
  draft.setTask(number, next);
  draft.log("task_retried", { stage: task.stageNumber, task: number });
});

const waitingForUser = step(function* (draft: Draft, number: number) {
  yield* requireOpen(draft);
  yield* draft.task(number);
  const attempt = draft.openAttempt(number);
  if (attempt?.phase !== "awaiting_human") return yield* refuse("attempt_moved_on", number);
  return attempt;
});

/** Every check passed: the user looks at it, or it goes straight to the factory branch. */
const passChecks = step(function* (draft: Draft, attempt: FactoryAttempt) {
  const task = yield* draft.task(attempt.taskNumber);
  if (!task.needsHumanReview) return draft.setAttempt(attempt, { phase: "merging", request: null });
  draft.setAttempt(attempt, { phase: "awaiting_human", request: null });
  needAttention(draft, task, { kind: "human_review", audience: "user", detail: null });
});

interface Reviewed {
  readonly stageNumber: number;
  readonly taskNumber: number | null;
}
const isOpenAbout = (finding: FactoryFinding, about: Reviewed) =>
  finding.status === "open" &&
  finding.stageNumber === about.stageNumber &&
  finding.taskNumber === about.taskNumber;
const blocks = (finding: FactoryFinding, about: Reviewed) =>
  isOpenAbout(finding, about) && finding.severity === "blocking";

/** Takes a reviewer's findings in. True when nothing it or an earlier review found still blocks. */
function recordReview(draft: Draft, about: Reviewed, verdict: ReviewVerdict): boolean {
  draft.setFindings((finding) =>
    isOpenAbout(finding, about) && verdict.fixedFindings.includes(finding.number)
      ? { ...finding, status: "fixed" }
      : finding,
  );
  const first = draft.snapshot.findings.length + 1;
  draft.snapshot = {
    ...draft.snapshot,
    findings: [
      ...draft.snapshot.findings,
      ...verdict.findings.map((finding, index) => ({
        ...finding,
        ...about,
        number: first + index,
        status: "open" as const,
      })),
    ],
  };
  return !draft.snapshot.findings.some((finding) => blocks(finding, about));
}

/** Work that passed its test goes on without another attempt once no finding holds it back. */
const passSettledReview = step(function* (draft: Draft, taskNumber: number | null) {
  const task = draft.snapshot.tasks.find((task) => task.number === taskNumber && isLive(task));
  if (task?.attention?.kind !== "attempts_exhausted") return;
  const attempt = draft.attemptsOf(task.number).at(-1);
  if (attempt?.outcome !== "review_rejected") return;
  if (
    draft.snapshot.findings.some((finding) =>
      blocks(finding, { stageNumber: task.stageNumber, taskNumber }),
    )
  )
    return;
  draft.setTask(task.number, {
    column: "review",
    attention: null,
    retryModel: null,
    retryNote: null,
  });
  draft.setAttempt(attempt, { outcome: null, endedAt: null });
  yield* passChecks(draft, attempt);
});

const openFinding = step(function* (draft: Draft, number: number) {
  yield* requireOpen(draft);
  const finding = draft.snapshot.findings.find((finding) => finding.number === number);
  return finding?.status === "open" ? finding : yield* refuse("finding_missing");
});

const settleFinding = step(function* (
  draft: Draft,
  finding: FactoryFinding,
  status: "dismissed" | "converted",
) {
  draft.setFindings((other) => (other.number === finding.number ? { ...other, status } : other));
  draft.log("finding_resolved", {
    stage: finding.stageNumber,
    task: finding.taskNumber ?? undefined,
    detail: status,
  });
  yield* passSettledReview(draft, finding.taskNumber);
});

const convertFinding = step(function* (
  draft: Draft,
  number: number,
  difficulty: FactoryDifficulty,
) {
  const finding = yield* openFinding(draft, number);
  const stage = draft.snapshot.stages.find(
    (stage) => stage.number >= finding.stageNumber && stage.status !== "done",
  );
  if (stage === undefined) return yield* refuse("stage_missing");
  const place = finding.line === null ? finding.file : `${finding.file}:${finding.line}`;
  const unfinished =
    finding.taskNumber !== null && (yield* draft.task(finding.taskNumber)).column !== "done";
  yield* addTask(draft, {
    stageNumber: stage.number,
    title: finding.text.split("\n", 1)[0]!.slice(0, 120),
    description: `${place}\n\n${finding.text}`,
    acceptanceCriteria: [finding.text],
    // The code it is about is not on the factory branch before that task is done.
    dependsOn: unfinished ? [finding.taskNumber] : [],
    difficulty,
    needsHumanReview: false,
    cardModel: null,
    orchestratorPick: null,
  });
  yield* settleFinding(draft, finding, "converted");
});

/** Leaves everything ready to start again by itself once the factory resumes. */
function stopRunning(draft: Draft) {
  for (const attempt of draft.snapshot.attempts) {
    if (!["working", "testing", "reviewing"].includes(attempt.phase)) continue;
    endAttempt(draft, attempt, "stopped");
    draft.setTask(attempt.taskNumber, {
      column: "todo",
      retryModel: attempt.model,
      retryNote: attempt.instructions,
    });
    draft.log("task_stopped", { task: attempt.taskNumber });
  }
  for (const stage of draft.snapshot.stages) {
    if (stage.status === "checking" || stage.status === "reviewing") beginStageCheck(draft, stage);
  }
}

const recordRequest = step(function* (
  draft: Draft,
  threadId: ThreadId,
  request: Omit<FactoryRequest, "proposal"> | null,
) {
  const attempt = draft.snapshot.attempts.find(
    ({ phase, workerThreadId, testerThreadId, reviewerThreadId }) =>
      (phase === "working" && workerThreadId === threadId) ||
      (phase === "testing" && testerThreadId === threadId) ||
      (phase === "reviewing" && reviewerThreadId === threadId),
  );
  const stage = draft.snapshot.stages.find(
    ({ status, testerThreadId, reviewerThreadId }) =>
      (status === "checking" && testerThreadId === threadId) ||
      (status === "reviewing" && reviewerThreadId === threadId),
  );
  const waiting = attempt ?? stage;
  if (waiting === undefined) return yield* refuse("attempt_moved_on");
  if (request !== null && waiting.request?.requestId === request.requestId) return;
  const next = request === null ? null : { ...request, proposal: null };
  if (attempt !== undefined) draft.setAttempt(attempt, { request: next });
  else if (stage !== undefined) draft.setStage(stage.number, { request: next });
  if (request === null) return;
  draft.log("task_attention", {
    stage: stage?.number,
    task: attempt?.taskNumber,
    detail: request.kind,
  });
});

const passQuestionOn = step(function* (
  draft: Draft,
  { requestId, proposal }: Extract<FactoryCommand, { type: "question.passOn" }>,
) {
  yield* requireOpen(draft);
  const asks = ({ request }: Pick<FactoryAttempt, "request">) =>
    request?.kind === "question" && request.requestId === requestId;
  const attempt = draft.snapshot.attempts.find(asks);
  const stage = draft.snapshot.stages.find(asks);
  const request = (attempt ?? stage)?.request;
  if (!request) return yield* refuse("question_missing");
  if (attempt !== undefined) draft.setAttempt(attempt, { request: { ...request, proposal } });
  else if (stage !== undefined) draft.setStage(stage.number, { request: { ...request, proposal } });
  draft.log("question_passed_on", { stage: stage?.number, task: attempt?.taskNumber });
});

const applyCommand = step(function* (draft: Draft, command: FactoryCommand) {
  if (draft.actor !== "user" && USER_COMMANDS.has(command.type)) return yield* refuse("user_only");
  const { status } = draft.factory;
  switch (command.type) {
    case "plan.save":
      return yield* savePlan(draft, command.plan);
    case "settings.update":
      return yield* updateSettings(draft, command.patch);
    case "factory.start":
      return yield* start(draft);
    case "factory.pause":
      if (status !== "running") return yield* refuse("wrong_status");
      draft.setFactory({ status: "paused" });
      if (command.stopRunning === true) stopRunning(draft);
      return draft.log("factory_paused");
    case "factory.resume":
      if (status !== "paused") return yield* refuse("wrong_status");
      draft.setFactory({ status: "running", problem: null });
      return draft.log("factory_resumed");
    case "factory.cancel":
      yield* requireOpen(draft);
      for (const attempt of draft.snapshot.attempts) {
        if (isOpen(attempt)) endAttempt(draft, attempt, "stopped");
      }
      for (const task of draft.snapshot.tasks) {
        if (task.attention !== null) draft.setTask(task.number, { attention: null });
      }
      draft.setFactory({ status: "cancelled", endedAt: draft.at });
      return draft.log("factory_cancelled");
    case "stage.add": {
      yield* requireOpen(draft);
      const number = draft.snapshot.stages.length + 1;
      draft.snapshot = {
        ...draft.snapshot,
        stages: [
          ...draft.snapshot.stages,
          newStage(number, command.stage.title, command.stage.goal),
        ],
      };
      return draft.log("stage_added", { stage: number });
    }
    case "stage.approve":
      if (status !== "awaiting_approval") return yield* refuse("wrong_status");
      draft.setFactory({ status: "running" });
      return startNextStage(draft);
    case "stage.recheck": {
      yield* requireOpen(draft);
      const stage = yield* draft.stage(command.stageNumber);
      if (stage.status !== "active" || stage.problem === null) return yield* refuse("wrong_status");
      return beginStageCheck(draft, stage);
    }
    case "task.add":
      return yield* addTask(draft, command.task);
    case "task.edit":
      return yield* editTask(draft, command.taskNumber, command.patch);
    case "task.remove":
      return yield* removeTask(draft, command.taskNumber);
    case "task.stop":
      return yield* stopTask(draft, command.taskNumber);
    case "task.retry":
      return yield* retryTask(draft, command.taskNumber, command);
    case "task.accept": {
      const attempt = yield* waitingForUser(draft, command.taskNumber);
      draft.setAttempt(attempt, { phase: "merging" });
      draft.setTask(command.taskNumber, { attention: null });
      return draft.log("task_accepted", { task: command.taskNumber });
    }
    case "task.sendBack": {
      const attempt = yield* waitingForUser(draft, command.taskNumber);
      draft.log("task_sent_back", { task: command.taskNumber, detail: command.note });
      return yield* redo(draft, attempt, "human_rejected", command.note);
    }
    case "finding.dismiss":
      return yield* settleFinding(
        draft,
        yield* openFinding(draft, command.findingNumber),
        "dismissed",
      );
    case "finding.convert":
      return yield* convertFinding(draft, command.findingNumber, command.difficulty);
    case "question.passOn":
      return yield* passQuestionOn(draft, command);
  }
});

const stageIn = step(function* (
  draft: Draft,
  report: { readonly stageNumber: number; readonly check: number },
  status: FactoryStage["status"],
) {
  const stage = yield* draft.stage(report.stageNumber);
  if (stage.status !== status || stage.check !== report.check) {
    return yield* refuse("attempt_moved_on");
  }
});

const applyReport = step(function* (draft: Draft, report: FactoryReport) {
  if (report.type === "factory.merged") {
    draft.setFactory({ mergedAt: draft.at });
    return draft.log("factory_merged", { detail: draft.factory.workspace?.baseBranch });
  }
  yield* requireOpen(draft);
  switch (report.type) {
    case "factory.workspace":
      return draft.setFactory({ workspace: report.workspace });
    case "factory.failed":
      if (draft.factory.status !== "running") return yield* refuse("wrong_status");
      draft.setFactory({ status: "paused", problem: report.detail });
      return draft.log("factory_paused", { detail: report.detail });
    case "factory.costLimit":
      draft.setFactory({ costLimitReached: report.reached });
      return report.reached ? draft.log("cost_limit_reached") : undefined;
    case "thread.request":
      return yield* recordRequest(draft, report.threadId, report.request);
    case "task.start": {
      const task = readyFactoryTasks(draft.snapshot, draft.parallelLimit).find(
        (task) => task.number === report.taskNumber,
      );
      if (task === undefined) return yield* refuse("task_not_ready", report.taskNumber);
      const model = resolveFactoryTaskModel(draft.factory, task);
      if (model !== null) return beginAttempt(draft, task, model.selection, task.retryNote);
      return needAttention(draft, task, {
        kind: "model_needed",
        audience: "orchestrator",
        detail: null,
      });
    }
    case "attempt.thread": {
      const phase = ({ worker: "working", tester: "testing", reviewer: "reviewing" } as const)[
        report.role
      ];
      const attempt = yield* draft.attemptIn(report, phase);
      return draft.setAttempt(attempt, { [`${report.role}ThreadId`]: report.threadId });
    }
    case "attempt.worked": {
      const attempt = yield* draft.attemptIn(report, "working");
      draft.setAttempt(attempt, { workSummary: report.summary });
      if ("conflict" in report.result) {
        const { conflict } = report.result;
        draft.log("task_merge_conflict", { task: report.taskNumber, detail: conflict });
        return yield* redo(draft, attempt, "merge_conflict", conflict);
      }
      const { commitSha } = report.result;
      draft.setAttempt(attempt, { phase: "testing", commitSha, request: null });
      draft.setTask(report.taskNumber, { column: "test" });
      return draft.log("task_test_started", { task: report.taskNumber });
    }
    case "attempt.needsHelp": {
      const attempt = yield* draft.attemptIn(report, "working");
      const task = yield* draft.task(report.taskNumber);
      endAttempt(draft, attempt, "needs_help", report.detail);
      draft.setTask(task.number, { retryModel: attempt.model });
      return needAttention(draft, task, {
        kind: "help_needed",
        audience: "orchestrator",
        detail: report.detail,
      });
    }
    case "attempt.stopped":
      yield* draft.attemptIn(report, "working", "testing", "reviewing");
      return yield* stopTask(draft, report.taskNumber);
    case "attempt.tested": {
      const attempt = yield* draft.attemptIn(report, "testing");
      if (!report.passed) {
        draft.log("task_test_failed", { task: report.taskNumber, detail: report.summary });
        return yield* redo(draft, attempt, "test_failed", report.summary);
      }
      draft.setAttempt(attempt, { testSummary: report.summary, note: report.summary });
      if (draft.factory.reviewMode !== "per_task") return yield* passChecks(draft, attempt);
      draft.setAttempt(attempt, { phase: "reviewing", request: null });
      draft.setTask(report.taskNumber, { column: "review" });
      return draft.log("task_review_started", { task: report.taskNumber });
    }
    case "attempt.reviewed": {
      const attempt = yield* draft.attemptIn(report, "reviewing");
      const { stageNumber } = yield* draft.task(report.taskNumber);
      if (recordReview(draft, { stageNumber, taskNumber: report.taskNumber }, report)) {
        draft.setAttempt(attempt, { note: report.summary });
        return yield* passChecks(draft, attempt);
      }
      draft.log("task_review_rejected", { task: report.taskNumber, detail: report.summary });
      return yield* redo(draft, attempt, "review_rejected", report.summary);
    }
    case "attempt.merged": {
      const attempt = yield* draft.attemptIn(report, "merging");
      if ("conflict" in report.result) {
        const { conflict } = report.result;
        draft.log("task_merge_conflict", { task: report.taskNumber, detail: conflict });
        return yield* redo(draft, attempt, "merge_conflict", conflict);
      }
      const { workspace } = draft.factory;
      if (workspace !== null) {
        const { headCommit } = report.result;
        draft.setFactory({ workspace: { ...workspace, headCommit } });
      }
      endAttempt(draft, attempt, "passed");
      draft.setTask(report.taskNumber, { column: "done" });
      draft.log("task_done", { task: report.taskNumber });
      return settleStage(draft);
    }
    case "attempt.runFailed": {
      const attempt = yield* draft.attemptIn(report, "working", "testing", "reviewing", "merging");
      const task = yield* draft.task(report.taskNumber);
      endAttempt(draft, attempt, "run_failed", report.detail);
      draft.setTask(task.number, {
        retryModel: attempt.model,
        retryNote: attempt.instructions,
      });
      return needAttention(draft, task, {
        kind: "run_failed",
        audience: "orchestrator",
        detail: report.detail,
      });
    }
    case "stage.thread": {
      const phase = report.role === "tester" ? "checking" : "reviewing";
      yield* stageIn(draft, report, phase);
      return draft.setStage(report.stageNumber, { [`${report.role}ThreadId`]: report.threadId });
    }
    case "stage.runFailed":
      yield* stageIn(
        draft,
        report,
        (yield* draft.stage(report.stageNumber)).status === "reviewing" ? "reviewing" : "checking",
      );
      return failStage(draft, report.stageNumber, report.detail);
    case "stage.checked":
      yield* stageIn(draft, report, "checking");
      if (!report.passed) return failStage(draft, report.stageNumber, report.summary);
      draft.setStage(report.stageNumber, { checkSummary: report.summary });
      if (draft.factory.reviewMode !== "per_stage") return finishStage(draft, report.stageNumber);
      return draft.setStage(report.stageNumber, { status: "reviewing", request: null });
    case "stage.reviewed":
      yield* stageIn(draft, report, "reviewing");
      return recordReview(draft, { stageNumber: report.stageNumber, taskNumber: null }, report)
        ? finishStage(draft, report.stageNumber)
        : failStage(draft, report.stageNumber, report.summary);
  }
});

const finish =
  <Input>(apply: (draft: Draft, input: Input) => Outcome) =>
  (
    snapshot: FactorySnapshot,
    input: Input,
    context: TransitionContext,
  ): Result.Result<Transition, FactoryActionError> => {
    const draft = new Draft(snapshot, context);
    return Result.map(apply(draft, input), () => {
      draft.setFactory({ updatedAt: context.at });
      return { snapshot: draft.snapshot, events: draft.events };
    });
  };

/** Applies the commands in order. When one is refused, none of them counts. */
export const commandFactory = finish(
  step(function* (draft: Draft, commands: ReadonlyArray<FactoryCommand>) {
    for (const command of commands) yield* applyCommand(draft, command);
  }),
);
export const reportFactory = finish(applyReport);

/** Why the user could not start the plan as it is. Null once it has started. */
export function factoryStartProblem(snapshot: FactorySnapshot): FactoryActionError | null {
  const { factory } = snapshot;
  if (factory.status !== "planning") return null;
  const started = commandFactory(snapshot, [{ type: "factory.start" }], {
    actor: "user",
    at: factory.updatedAt,
    parallelLimit: factory.maxParallelTasks,
  });
  return Result.isFailure(started) ? started.failure : null;
}
