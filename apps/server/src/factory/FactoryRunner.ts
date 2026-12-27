import {
  CommandId,
  type FactoryAttempt,
  factoryCost,
  type FactoryId,
  type FactorySnapshot,
  type FactoryWorkspace,
  isFactoryCostLimitReached,
  MessageId,
  type ModelSelection,
  type OrchestrationV2FactoryOrigin,
  resolveFactoryCheckerModel,
  ThreadId,
} from "@better-code/contracts";
import * as KeyedLock from "@better-code/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowAgents from "../workflows/WorkflowAgents.ts";
import * as FactoryCheckouts from "./FactoryCheckouts.ts";
import {
  type FactoryAttemptJob,
  type FactoryJob,
  type FactoryStageJob,
  factoryWakePrefix,
  factoryWakes,
  openFactoryJobs,
} from "./factoryJobs.ts";
import {
  missingResult,
  reviewerPrompt,
  reviewerResult,
  stageReviewerPrompt,
  stageTesterPrompt,
  testerPrompt,
  testerResult,
  workerPrompt,
  workerResult,
} from "./factoryPrompts.ts";
import * as FactoryService from "./FactoryService.ts";
import { type FactoryReport, readyFactoryTasks } from "./factoryTransitions.ts";
import * as FactoryUsage from "./FactoryUsage.ts";

/** Keeps the work of every open factory going, from the stored state alone. */
export class FactoryRunner extends Context.Service<
  FactoryRunner,
  { readonly start: Effect.Effect<void, never, Scope.Scope> }
>()("better-code/factory/FactoryRunner") {}

export class FactoryJobError extends Schema.TaggedError<FactoryJobError>()("FactoryJobError", {
  reason: Schema.Literals(["checkout_missing", "model_missing", "no_result", "agent_failed"]),
}) {
  override get message(): string {
    return {
      checkout_missing: "The checkout this work happened in is gone.",
      model_missing: "No model is chosen for this role.",
      no_result: "The agent ended its turn without a result.",
      agent_failed: "The agent's turn failed.",
    }[this.reason];
  }
}

// An agent can end its turn to wait for something that wakes it, and submit its result later.
const QUIET = Duration.minutes(5);

type AgentInput = Parameters<WorkflowAgents.WorkflowAgents["Service"]["start"]>[0];
type Place = Pick<AgentInput, "thread" | "launch">;

const inWorktree = (worktreePath: string, branch: string | null): Place => ({
  thread: undefined,
  launch: {
    workspace: {
      type: "existing_worktree",
      worktreePath,
      ...(branch === null ? {} : { branch }),
    },
  },
});
const inNewWorktree = (baseRef: string, branch: string): Place => ({
  thread: undefined,
  launch: { workspace: { type: "worktree", baseRef, branch } },
});

const make = Effect.gen(function* () {
  const factories = yield* FactoryService.FactoryService;
  const checkouts = yield* FactoryCheckouts.FactoryCheckouts;
  const agents = yield* WorkflowAgents.WorkflowAgents;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const usage = yield* FactoryUsage.FactoryUsage;
  const scope = yield* Effect.scope;
  const running = yield* FiberMap.make<string>();
  /** The turn each running job waits for, which is stopped with the job. */
  const turns = new Map<string, WorkflowAgents.AgentTurn>();
  /** The factory branch takes one merge at a time. */
  const branchLock = yield* KeyedLock.make<FactoryId>();
  const told = new Set<string>();

  /** Runs one agent to its result. The same `key` finds the same turn again after a restart. */
  const askAgent = Effect.fn("FactoryRunner.askAgent")(function* <A>(input: {
    readonly key: string;
    readonly snapshot: FactorySnapshot;
    readonly origin: OrchestrationV2FactoryOrigin;
    readonly title: string;
    readonly prompt: string;
    readonly place: Place;
    readonly model: ModelSelection;
    readonly result: {
      readonly decode: (output: unknown) => Option.Option<A>;
      readonly outputSchema: NonNullable<AgentInput["outputSchema"]>;
    };
    /** Whether the work means nothing without the result, so the agent is asked for it again. */
    readonly needsResult: boolean;
    readonly onThread: (threadId: ThreadId) => FactoryReport;
  }) {
    const { factory } = input.snapshot;
    // A turn that started but is not in `turns` could no longer be stopped.
    const start = (key: string, prompt: string, place: Place) =>
      agents
        .start({
          key,
          origin: input.origin,
          title: input.title,
          prompt,
          outputSchema: input.result.outputSchema,
          model: input.model,
          project: factory.projectId,
          ...place,
        })
        .pipe(
          Effect.tap((turn) => Effect.sync(() => turns.set(input.key, turn))),
          Effect.uninterruptible,
        );
    let turn = yield* start(input.key, input.prompt, input.place);
    const threadId = ThreadId.make(turn.threadId);
    yield* factories.report(factory.id, input.onThread(threadId));
    let ended = yield* agents.result(turn, { quiet: QUIET });
    let output = input.result.decode(ended.output);
    if (input.needsResult && ended.ending === "completed" && Option.isNone(output)) {
      turn = yield* start(`${input.key}/again`, missingResult, {
        thread: threadId,
        launch: undefined,
      });
      ended = yield* agents.result(turn, { quiet: QUIET });
      output = input.result.decode(ended.output);
    }
    turns.delete(input.key);
    if (ended.ending === "failed") return yield* new FactoryJobError({ reason: "agent_failed" });
    if (ended.ending === "stopped") return { threadId, stopped: true as const };
    if (input.needsResult && Option.isNone(output)) {
      return yield* new FactoryJobError({ reason: "no_result" });
    }
    return { threadId, stopped: false as const, output, reply: ended.reply };
  });

  const checkoutOf = Effect.fnUntraced(function* (threadId: ThreadId | null) {
    if (threadId === null) return null;
    const shell = yield* threads.getThreadShell(threadId);
    const worktreePath = shell?.worktreePath ?? null;
    if (shell === null || worktreePath === null) return null;
    return (yield* checkouts.exists(worktreePath))
      ? { cwd: worktreePath, branch: shell.branch }
      : null;
  });

  const checkerModel = (snapshot: FactorySnapshot, role: "tester" | "reviewer") =>
    Effect.suspend(() => {
      const model = resolveFactoryCheckerModel(snapshot.factory, role);
      return model === null
        ? Effect.fail(new FactoryJobError({ reason: "model_missing" }))
        : Effect.succeed(model);
    });

  /** Puts the task's checkout in order for the next attempt, and says where that one works. */
  const placeWorker = Effect.fn("FactoryRunner.placeWorker")(function* (
    workspace: FactoryWorkspace,
    attempt: FactoryAttempt,
    last: FactoryAttempt | undefined,
  ) {
    const canContinue =
      last !== undefined &&
      last.workerThreadId !== null &&
      last.outcome !== "run_failed" &&
      Equal.equals(last.model, attempt.model);
    const same = {
      worker: "same" as const,
      place: { thread: last?.workerThreadId ?? undefined, launch: undefined },
    };
    // Already started before a restart: only the same request finds the same turn.
    if (attempt.workerThreadId !== null && attempt.workerThreadId === last?.workerThreadId) {
      return same;
    }
    const checkout = yield* checkoutOf(last?.workerThreadId ?? null);
    if (last === undefined || checkout === null) {
      const suffix = attempt.ordinal === 1 ? "" : `-${attempt.ordinal}`;
      return {
        worker: last === undefined ? ("first" as const) : ("next" as const),
        place: inNewWorktree(
          last?.commitSha ?? workspace.branch,
          `${workspace.branch}-task-${attempt.taskNumber}${suffix}`,
        ),
      };
    }
    const { cwd, branch } = checkout;
    if (attempt.workerThreadId === null && last.commitSha !== null && branch !== null) {
      yield* checkouts.reset({ cwd, branch, commit: last.commitSha });
      // The conflict came up on the factory branch, so the worker needs it here to resolve it.
      if (last.outcome === "merge_conflict") {
        yield* checkouts.save({ cwd, workspace, subject: `#${attempt.taskNumber}` });
      }
    }
    return canContinue ? same : { worker: "next" as const, place: inWorktree(cwd, branch) };
  });

  const work = Effect.fn("FactoryRunner.work")(function* (
    key: string,
    snapshot: FactorySnapshot,
    workspace: FactoryWorkspace,
    { task, attempt }: FactoryAttemptJob,
  ) {
    const { factory } = snapshot;
    const about = { taskNumber: task.number, ordinal: attempt.ordinal };
    const last = snapshot.attempts.findLast(
      (other) =>
        other.taskNumber === task.number &&
        other.ordinal < attempt.ordinal &&
        other.workerThreadId !== null,
    );
    const { worker, place } = yield* placeWorker(workspace, attempt, last);
    const done = yield* askAgent({
      key,
      snapshot,
      origin: { factoryId: factory.id, taskNumber: task.number, role: "worker" },
      title: `#${task.number} ${task.title}`,
      prompt: workerPrompt(snapshot, task, attempt, worker),
      place,
      model: attempt.model,
      result: workerResult,
      needsResult: false,
      onThread: (threadId) => ({ type: "attempt.thread", ...about, role: "worker", threadId }),
    });
    if (done.stopped)
      return yield* factories.report(factory.id, { type: "attempt.stopped", ...about });
    // A worker that forgot to submit still did the work, which the test judges anyway.
    const { status, summary } = Option.getOrElse(done.output, () => ({
      status: "done" as const,
      summary: done.reply,
    }));
    if (status === "needs_help") {
      return yield* factories.report(factory.id, {
        type: "attempt.needsHelp",
        ...about,
        detail: summary,
      });
    }
    const checkout = yield* checkoutOf(done.threadId);
    if (checkout === null) return yield* new FactoryJobError({ reason: "checkout_missing" });
    const saved = yield* checkouts.save({
      cwd: checkout.cwd,
      workspace,
      subject: `#${task.number} ${task.title}`,
    });
    return yield* factories.report(factory.id, {
      type: "attempt.worked",
      ...about,
      summary,
      result: saved,
    });
  });

  const check = Effect.fn("FactoryRunner.check")(function* (
    key: string,
    snapshot: FactorySnapshot,
    { task, attempt, started }: FactoryAttemptJob,
    role: "tester" | "reviewer",
  ) {
    const { factory } = snapshot;
    const about = { taskNumber: task.number, ordinal: attempt.ordinal };
    const checkout = yield* checkoutOf(attempt.workerThreadId);
    if (checkout === null || attempt.commitSha === null) {
      return yield* new FactoryJobError({ reason: "checkout_missing" });
    }
    const { cwd, branch } = checkout;
    if (!started && branch !== null) {
      yield* checkouts.reset({ cwd, branch, commit: attempt.commitSha });
    }
    const agent = {
      key,
      snapshot,
      origin: { factoryId: factory.id, taskNumber: task.number, role },
      place: inWorktree(cwd, branch),
      model: yield* checkerModel(snapshot, role),
      needsResult: true,
      onThread: (threadId: ThreadId): FactoryReport => ({
        type: "attempt.thread",
        ...about,
        role,
        threadId,
      }),
    };
    if (role === "tester") {
      const done = yield* askAgent({
        ...agent,
        title: `Test #${task.number} ${task.title}`,
        prompt: testerPrompt(snapshot, task, attempt),
        result: testerResult,
      });
      if (done.stopped) {
        return yield* factories.report(factory.id, { type: "attempt.stopped", ...about });
      }
      return yield* Effect.forEach(Option.toArray(done.output), (verdict) =>
        factories.report(factory.id, { type: "attempt.tested", ...about, ...verdict }),
      );
    }
    const done = yield* askAgent({
      ...agent,
      title: `Review #${task.number} ${task.title}`,
      prompt: reviewerPrompt(snapshot, task, attempt),
      result: reviewerResult,
    });
    if (done.stopped) {
      return yield* factories.report(factory.id, { type: "attempt.stopped", ...about });
    }
    return yield* Effect.forEach(Option.toArray(done.output), (verdict) =>
      factories.report(factory.id, { type: "attempt.reviewed", ...about, ...verdict }),
    );
  });

  const merge = Effect.fn("FactoryRunner.merge")(function* (
    { factory }: FactorySnapshot,
    workspace: FactoryWorkspace,
    { task, attempt }: FactoryAttemptJob,
  ) {
    const { commitSha } = attempt;
    if (commitSha === null) return yield* new FactoryJobError({ reason: "checkout_missing" });
    const landed = yield* branchLock.withLock(
      factory.id,
      checkouts.land({ workspace, commitSha, subject: `#${task.number} ${task.title}` }),
    );
    return yield* factories.report(factory.id, {
      type: "attempt.merged",
      taskNumber: task.number,
      ordinal: attempt.ordinal,
      result: "conflict" in landed ? landed : { headCommit: landed.commitSha },
    });
  });

  const checkStage = Effect.fn("FactoryRunner.checkStage")(function* (
    key: string,
    snapshot: FactorySnapshot,
    workspace: FactoryWorkspace,
    { stage, role, started }: FactoryStageJob,
  ) {
    const { factory } = snapshot;
    const about = { stageNumber: stage.number, check: stage.check };
    const agent = {
      key,
      snapshot,
      origin: { factoryId: factory.id, taskNumber: null, role },
      model: yield* checkerModel(snapshot, role),
      needsResult: true,
      onThread: (threadId: ThreadId): FactoryReport => ({
        type: "stage.thread",
        ...about,
        role,
        threadId,
      }),
    };
    const stopped = {
      type: "stage.runFailed",
      ...about,
      detail: "The check was stopped.",
    } as const;
    if (role === "tester") {
      const done = yield* askAgent({
        ...agent,
        title: `Check stage ${stage.number}: ${stage.title}`,
        prompt: stageTesterPrompt(snapshot, stage, workspace),
        place: inNewWorktree(
          workspace.branch,
          `${workspace.branch}-stage-${stage.number}-check-${stage.check}`,
        ),
        result: testerResult,
      });
      if (done.stopped) return yield* factories.report(factory.id, stopped);
      return yield* Effect.forEach(Option.toArray(done.output), (verdict) =>
        factories.report(factory.id, { type: "stage.checked", ...about, ...verdict }),
      );
    }
    const checkout = yield* checkoutOf(stage.testerThreadId);
    if (checkout === null) return yield* new FactoryJobError({ reason: "checkout_missing" });
    const { cwd, branch } = checkout;
    if (!started && branch !== null) {
      yield* checkouts.reset({ cwd, branch, commit: workspace.headCommit });
    }
    const done = yield* askAgent({
      ...agent,
      title: `Review stage ${stage.number}: ${stage.title}`,
      prompt: stageReviewerPrompt(snapshot, stage, workspace),
      place: inWorktree(cwd, branch),
      result: reviewerResult,
    });
    if (done.stopped) return yield* factories.report(factory.id, stopped);
    return yield* Effect.forEach(Option.toArray(done.output), (verdict) =>
      factories.report(factory.id, { type: "stage.reviewed", ...about, ...verdict }),
    );
  });

  /** Tells the factory that a job broke. A job it no longer waits for has nothing to tell. */
  const settled = <A, E extends { readonly _tag: string; readonly message: string }, R>(
    factoryId: FactoryId,
    effect: Effect.Effect<A, E, R>,
    broken: (detail: string) => FactoryReport,
  ) =>
    effect.pipe(
      Effect.catchDefect((defect) =>
        Effect.logError("A factory job died", { factoryId, defect }).pipe(
          Effect.andThen(factories.report(factoryId, broken("The server could not do this step."))),
        ),
      ),
      Effect.catch((error) =>
        error._tag === "FactoryActionError"
          ? Effect.void
          : Effect.logWarning("A factory job failed", { factoryId, error }).pipe(
              Effect.andThen(factories.report(factoryId, broken(error.message))),
            ),
      ),
      Effect.catch((error) =>
        error._tag === "FactoryActionError"
          ? Effect.void
          : Effect.logError("Could not record a failed factory job", { factoryId, error }),
      ),
      Effect.asVoid,
    );

  const perform = Effect.fnUntraced(function* (
    key: string,
    snapshot: FactorySnapshot,
    job: FactoryJob,
  ) {
    const { factory } = snapshot;
    const { workspace } = factory;
    if (workspace === null) return;
    const ready = branchLock.withLock(factory.id, checkouts.ensure(factory.projectId, workspace));
    if (job.type === "stage") {
      const { number: stageNumber, check } = job.stage;
      return yield* settled(
        factory.id,
        Effect.andThen(ready, checkStage(key, snapshot, workspace, job)),
        (detail) => ({ type: "stage.runFailed", stageNumber, check, detail }),
      );
    }
    const { taskNumber, ordinal } = job.attempt;
    yield* settled(
      factory.id,
      Effect.gen(function* () {
        yield* ready;
        if (job.role === "worker") yield* work(key, snapshot, workspace, job);
        else if (job.role === "merge") yield* merge(snapshot, workspace, job);
        else yield* check(key, snapshot, job, job.role);
      }),
      (detail) => ({ type: "attempt.runFailed", taskNumber, ordinal, detail }),
    );
  });

  const prepare = ({ factory }: FactorySnapshot) =>
    settled(
      factory.id,
      Effect.gen(function* () {
        const shell = yield* threads.getThreadShell(factory.orchestratorThreadId);
        const workspace = yield* checkouts.plan(factory, shell?.worktreePath ?? null);
        yield* factories.report(factory.id, { type: "factory.workspace", workspace });
      }),
      (detail) => ({ type: "factory.failed", detail }),
    );

  const stop = Effect.fnUntraced(function* (key: string) {
    yield* FiberMap.remove(running, key);
    const turn = turns.get(key);
    if (turn === undefined) return;
    turns.delete(key);
    yield* agents.interrupt({ threadId: turn.threadId, turnId: turn.turnId }).pipe(
      Effect.retry({ times: 2 }),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not stop a factory agent", { threadId: turn.threadId, cause }),
      ),
      // One provider that is slow to stop must not hold up the other factories.
      Effect.forkIn(scope),
    );
  });

  const tellOrchestrator = Effect.fnUntraced(function* (snapshot: FactorySnapshot) {
    const { id, orchestratorThreadId } = snapshot.factory;
    for (const { key, summary, text } of factoryWakes(snapshot)) {
      const wakeId = `${factoryWakePrefix(id)}${key}`;
      if (told.has(wakeId)) continue;
      yield* threads
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(wakeId),
          threadId: orchestratorThreadId,
          messageId: MessageId.make(wakeId),
          text,
          notification: { source: { kind: "system" }, outcome: "updated", summary },
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          // The engine refuses a notification from anyone else.
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(
          Effect.andThen(Effect.sync(() => told.add(wakeId))),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not wake the factory's orchestrator", { wakeId, cause }),
          ),
        );
    }
  });

  /** Looks at the cost before anything starts, so a limit that was not raised far enough holds. */
  const checkCostLimit = Effect.fnUntraced(function* (snapshot: FactorySnapshot) {
    const { id, status, endedAt, costLimitUsd, costLimitReached } = snapshot.factory;
    if (status === "planning" || endedAt !== null) return snapshot;
    const reached =
      costLimitUsd !== null &&
      isFactoryCostLimitReached(costLimitUsd, factoryCost(yield* usage.get(id)));
    return reached === costLimitReached
      ? snapshot
      : yield* factories.report(id, { type: "factory.costLimit", reached });
  });

  /** Makes what runs match what the stored state says should. */
  const reconcile = Effect.fn("FactoryRunner.reconcile")(function* (factoryId: FactoryId) {
    let snapshot = yield* checkCostLimit(yield* factories.get(factoryId));
    const { factoryEnabled, factoryMaxParallelTasks } = yield* settings.getSettings;
    const keyOf = (name: string) => `factory/${factoryId}/${name}`;
    const open = new Set(openFactoryJobs(snapshot).map((job) => keyOf(job.key)));
    if (snapshot.factory.status === "running") open.add(keyOf("workspace"));
    for (const [key] of running) {
      if (key.startsWith(keyOf("")) && !open.has(key)) yield* stop(key);
    }
    yield* tellOrchestrator(snapshot);

    const mayStart = factoryEnabled && snapshot.factory.status === "running";
    if (mayStart && snapshot.factory.workspace === null) {
      yield* FiberMap.run(running, keyOf("workspace"), prepare(snapshot), { onlyIfMissing: true });
      return;
    }
    if (mayStart) {
      for (const task of readyFactoryTasks(snapshot, factoryMaxParallelTasks)) {
        snapshot = yield* factories.report(factoryId, {
          type: "task.start",
          taskNumber: task.number,
        });
      }
    }
    const jobs = openFactoryJobs(snapshot).map((job) => {
      const key = keyOf(job.key);
      return { key, job, isRunning: FiberMap.hasUnsafe(running, key) };
    });
    // Work sent back starts a new attempt at once, which may have to wait for room here.
    let room =
      Math.min(snapshot.factory.maxParallelTasks, factoryMaxParallelTasks) -
      jobs.filter(({ job, isRunning }) => job.type === "attempt" && (isRunning || job.started))
        .length;
    for (const { key, job, isRunning } of jobs) {
      if (isRunning) continue;
      if (!job.started) {
        if (!mayStart) continue;
        // At the limit a task that is already worked on still gets its test and review.
        const isNewWork = job.type === "stage" || job.role === "worker";
        if (isNewWork && snapshot.factory.costLimitReached) continue;
        if (job.type === "attempt" && room-- <= 0) continue;
      }
      yield* FiberMap.run(running, key, perform(key, snapshot, job), { onlyIfMissing: true });
    }
  });

  const attend = (factoryId: FactoryId) =>
    reconcile(factoryId).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("Could not attend to a factory", { factoryId, cause }),
      ),
    );
  const attendAll = factories.open.pipe(
    Effect.flatMap(Effect.forEach((factory) => attend(factory.id), { discard: true })),
  );

  return FactoryRunner.of({
    start: Effect.gen(function* () {
      const changes = yield* PubSub.subscribe(factories.changes);
      const costs = yield* PubSub.subscribe(usage.changes);
      const settingsChanges = yield* settings.subscribeChanges;
      yield* forkParked(
        attendAll.pipe(
          Effect.andThen(
            Stream.mergeAll(
              [
                Stream.fromSubscription(changes).pipe(Stream.map(attend)),
                Stream.fromSubscription(costs).pipe(Stream.map(attend)),
                settingsChanges.pipe(
                  Stream.map(({ factoryEnabled, factoryMaxParallelTasks }) =>
                    [factoryEnabled, factoryMaxParallelTasks].join(),
                  ),
                  Stream.changes,
                  Stream.map(() => attendAll),
                ),
              ],
              { concurrency: "unbounded" },
            ).pipe(Stream.runForEach((attention) => attention)),
          ),
        ),
      );
    }).pipe(Effect.withSpan("FactoryRunner.start")),
  });
});

export const layer = Layer.effect(FactoryRunner, make);
