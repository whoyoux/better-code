import {
  type FactoryCommand,
  type FactoryDifficulty,
  type FactoryId,
  type FactoryModelRules,
  type FactoryPlanInput,
  type FactorySnapshot,
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@better-code/contracts";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";

import Migration0135 from "../persistence/Migrations/135_Factories.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FactoryService from "./FactoryService.ts";
import * as FactoryStore from "./FactoryStore.ts";
import { factoryWakes } from "./factoryJobs.ts";
import { type FactoryReport, readyFactoryTasks } from "./factoryTransitions.ts";

const model = (name: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make("kilo"),
  model: name,
});
const rules: FactoryModelRules = {
  easy: model("small"),
  medium: model("middle"),
  hard: model("large"),
  tester: model("tester"),
  reviewer: model("reviewer"),
};

const planTask = (
  number: number,
  options: {
    readonly dependsOn?: ReadonlyArray<number>;
    readonly difficulty?: FactoryDifficulty;
    readonly needsHumanReview?: boolean;
    readonly acceptanceCriteria?: ReadonlyArray<string>;
  } = {},
): FactoryPlanInput["stages"][number]["tasks"][number] => ({
  number,
  title: `Task ${number}`,
  description: "",
  acceptanceCriteria: ["It works"],
  dependsOn: [],
  difficulty: "medium",
  needsHumanReview: false,
  orchestratorPick: null,
  ...options,
});
const planOf = (
  ...stages: ReadonlyArray<ReadonlyArray<ReturnType<typeof planTask>>>
): FactoryPlanInput => ({
  stages: stages.map((tasks, index) => ({ title: `Stage ${index + 1}`, goal: "", tasks })),
});

const layerTest = (settings: { factoryEnabled?: boolean; factoryMaxParallelTasks?: number } = {}) =>
  FactoryService.layer.pipe(
    Layer.provideMerge(FactoryStore.layer),
    Layer.provide(ServerSettings.layerTest({ factoryEnabled: true, ...settings })),
    Layer.provide(Layer.effectDiscard(Migration0135)),
    Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
    Layer.provide(NodeCrypto.layer),
  );

const input = {
  projectId: ProjectId.make("project"),
  orchestratorThreadId: ThreadId.make("orchestrator"),
  title: "Invoices",
  goal: "Export invoices",
};

/** A factory with shorthands that play the user, the orchestrator, and the runner. */
const openFactory = Effect.fnUntraced(function* (
  plan: FactoryPlanInput,
  settings: Extract<FactoryCommand, { type: "settings.update" }>["patch"] = {},
) {
  const service = yield* FactoryService.FactoryService;
  const { factory } = yield* service.create(input);
  const user = (command: FactoryCommand) => service.command(factory.id, "user", command);
  const orchestrator = (command: FactoryCommand) =>
    service.command(factory.id, "orchestrator", command);
  const report = (event: FactoryReport) => service.report(factory.id, event);
  const latest = Effect.fnUntraced(function* (taskNumber: number) {
    const { attempts } = yield* service.get(factory.id);
    return attempts.filter((attempt) => attempt.taskNumber === taskNumber).at(-1)!;
  });
  const about = Effect.fnUntraced(function* (taskNumber: number) {
    return { taskNumber, ordinal: (yield* latest(taskNumber)).ordinal };
  });
  const toTest = Effect.fnUntraced(function* (taskNumber: number) {
    return yield* report({
      type: "attempt.worked",
      ...(yield* about(taskNumber)),
      summary: "done",
      result: { commitSha: "work" },
    });
  });
  const tested = Effect.fnUntraced(function* (taskNumber: number, passed: boolean) {
    yield* toTest(taskNumber);
    return yield* report({
      type: "attempt.tested",
      ...(yield* about(taskNumber)),
      passed,
      summary: passed ? "ok" : "broken",
    });
  });
  const merged = Effect.fnUntraced(function* (taskNumber: number, conflict: string | null = null) {
    return yield* report({
      type: "attempt.merged",
      ...(yield* about(taskNumber)),
      result: conflict === null ? { headCommit: "merged" } : { conflict },
    });
  });
  yield* user({ type: "plan.save", plan });
  yield* user({
    type: "settings.update",
    patch: { modelRules: rules, reviewMode: "off", autonomy: "run_to_end", ...settings },
  });
  return {
    id: factory.id,
    service,
    user,
    orchestrator,
    report,
    latest,
    about,
    toTest,
    tested,
    merged,
    start: (taskNumber: number) => report({ type: "task.start", taskNumber }),
    run: user({ type: "factory.start" }),
  };
});

const taskIn = (snapshot: FactorySnapshot, number: number) =>
  snapshot.tasks.find((task) => task.number === number)!;
const reasonOf = <A, R>(
  effect: Effect.Effect<A, { readonly _tag: string; readonly reason?: unknown }, R>,
) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );

it.effect("a task goes across the whole board and its stage and factory end", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1)], [planTask(2)]), {
      reviewMode: "per_task",
      autonomy: "stop_after_stage",
    });
    yield* f.run;
    assert.equal(taskIn(yield* f.start(1), 1).column, "in_progress");
    yield* f.report({
      type: "attempt.thread",
      ...(yield* f.about(1)),
      role: "worker",
      threadId: ThreadId.make("worker"),
    });
    assert.equal((yield* f.latest(1)).workerThreadId, "worker");
    assert.equal(taskIn(yield* f.tested(1, true), 1).column, "review");
    yield* f.report({
      type: "attempt.reviewed",
      ...(yield* f.about(1)),
      summary: "clean",
      findings: [],
      fixedFindings: [],
    });
    const checking = yield* f.merged(1);
    assert.equal(taskIn(checking, 1).column, "done");
    assert.equal(checking.stages[0]?.status, "checking");

    const stopped = yield* f.report({
      type: "stage.checked",
      stageNumber: 1,
      check: 1,
      passed: true,
      summary: "ok",
    });
    assert.equal(stopped.factory.status, "awaiting_approval");
    assert.deepEqual(readyFactoryTasks(stopped, 4), []);
    assert.equal(yield* reasonOf(f.orchestrator({ type: "stage.approve" })), "user_only");
    const second = yield* f.user({ type: "stage.approve" });
    assert.deepEqual(
      readyFactoryTasks(second, 4).map((task) => task.number),
      [2],
    );

    yield* f.start(2);
    yield* f.tested(2, true);
    yield* f.report({
      type: "attempt.reviewed",
      ...(yield* f.about(2)),
      summary: "clean",
      findings: [],
      fixedFindings: [],
    });
    yield* f.merged(2);
    const ended = yield* f.report({
      type: "stage.checked",
      stageNumber: 2,
      check: 1,
      passed: true,
      summary: "ok",
    });
    assert.equal(ended.factory.status, "completed");
    assert.isNotNull(ended.factory.endedAt);
    // What was announced step by step is what is stored.
    assert.deepEqual(yield* f.service.get(f.id), ended);
    const events = yield* f.service.events(f.id);
    assert.deepEqual(
      events.map((event) => event.sequence),
      events.map((_, index) => index + 1),
    );
    assert.equal(events.at(-1)?.kind, "factory_completed");
    assert.equal(yield* reasonOf(f.user({ type: "task.remove", taskNumber: 2 })), "wrong_status");
  }).pipe(Effect.provide(layerTest())),
);

describe("starting", () => {
  it.effect.each([
    ["an empty plan", planOf(), {}, "plan_empty"],
    ["a stage without tasks", planOf([planTask(1)], []), {}, "plan_empty"],
    [
      "a task nobody can check",
      planOf([planTask(1, { acceptanceCriteria: [] })]),
      {},
      "criteria_missing",
    ],
    [
      "a task without a model",
      planOf([planTask(1)]),
      { modelRules: { tester: model("tester") } },
      "model_missing",
    ],
    ["no tester", planOf([planTask(1)]), { modelRules: { medium: model("m") } }, "model_missing"],
    [
      "review on without a reviewer",
      planOf([planTask(1)]),
      {
        reviewMode: "per_task" as const,
        modelRules: { medium: model("m"), tester: model("tester") },
      },
      "model_missing",
    ],
  ] as const)("refuses %s", ([, plan, settings, reason]) =>
    Effect.gen(function* () {
      const f = yield* openFactory(plan, settings);
      assert.equal(yield* reasonOf(f.run), reason);
      assert.equal((yield* f.service.get(f.id)).factory.status, "planning");
    }).pipe(Effect.provide(layerTest())),
  );

  it.effect.each([
    ["missing", planOf([planTask(1, { dependsOn: [9] })]), "dependency_missing"],
    [
      "of a later stage",
      planOf([planTask(1, { dependsOn: [2] })], [planTask(2)]),
      "dependency_later_stage",
    ],
    [
      "in a cycle",
      planOf([planTask(1, { dependsOn: [2] }), planTask(2, { dependsOn: [1] })]),
      "dependency_cycle",
    ],
    ["with a repeated number", planOf([planTask(1), planTask(1)]), "duplicate_task"],
  ] as const)("refuses to save a plan with a task %s", ([, plan, reason]) =>
    Effect.gen(function* () {
      assert.equal(yield* reasonOf(openFactory(plan)), reason);
    }).pipe(Effect.provide(layerTest())),
  );

  it.effect("needs the setting on, and one open factory per thread", () =>
    Effect.gen(function* () {
      const service = yield* FactoryService.FactoryService;
      yield* service.create(input);
      assert.equal(yield* reasonOf(service.create(input)), "thread_has_factory");
    }).pipe(
      Effect.provide(layerTest()),
      Effect.andThen(
        Effect.gen(function* () {
          const service = yield* FactoryService.FactoryService;
          assert.equal(yield* reasonOf(service.create(input)), "factory_disabled");
        }).pipe(Effect.provide(layerTest({ factoryEnabled: false }))),
      ),
    ),
  );
});

it.effect("starts only tasks whose dependencies are done, up to the lower limit", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(
      planOf([planTask(1), planTask(2, { dependsOn: [1] }), planTask(3), planTask(4)]),
    );
    const ready = (snapshot: FactorySnapshot) =>
      readyFactoryTasks(snapshot, 2).map((task) => task.number);
    assert.deepEqual(ready(yield* f.run), [1, 3]);
    assert.equal(yield* reasonOf(f.start(2)), "task_not_ready");
    yield* f.start(1);
    yield* f.start(3);
    assert.equal(yield* reasonOf(f.start(4)), "task_not_ready");

    yield* f.tested(1, true);
    assert.deepEqual(ready(yield* f.merged(1)), [2]);
    assert.deepEqual(ready(yield* f.user({ type: "factory.pause" })), []);
    assert.deepEqual(ready(yield* f.user({ type: "factory.resume" })), [2]);
    assert.equal(
      yield* reasonOf(f.orchestrator({ type: "settings.update", patch: { maxParallelTasks: 3 } })),
      "parallel_limit",
    );
  }).pipe(Effect.provide(layerTest({ factoryMaxParallelTasks: 2 }))),
);

describe("models", () => {
  it.effect("the card wins over a rule, and a rule over the orchestrator", () =>
    Effect.gen(function* () {
      const pick = { selection: model("picked"), reason: "fits" };
      const f = yield* openFactory(
        planOf([
          { ...planTask(1), orchestratorPick: pick },
          { ...planTask(2), orchestratorPick: pick },
          { ...planTask(3, { difficulty: "easy" }), orchestratorPick: pick },
        ]),
        { modelRules: { medium: model("middle"), tester: model("tester") } },
      );
      const cardModel = {
        type: "task.edit",
        taskNumber: 1,
        patch: { cardModel: model("mine") },
      } as const;
      assert.equal(yield* reasonOf(f.orchestrator(cardModel)), "user_only");
      yield* f.user(cardModel);
      // The orchestrator saves the plan again: what the user put on the card stays.
      yield* f.orchestrator({
        type: "plan.save",
        plan: planOf(
          [1, 2, 3].map((number) => ({
            ...planTask(number, { difficulty: number === 3 ? "easy" : "medium" }),
            orchestratorPick: pick,
          })),
        ),
      });
      yield* f.run;
      for (const number of [1, 2, 3]) yield* f.start(number);
      assert.equal((yield* f.latest(1)).model.model, "mine");
      assert.equal((yield* f.latest(2)).model.model, "middle");
      assert.equal((yield* f.latest(3)).model.model, "picked");
    }).pipe(Effect.provide(layerTest())),
  );

  it.effect("a changed rule leaves a task that already started on its model", () =>
    Effect.gen(function* () {
      const f = yield* openFactory(planOf([planTask(1), planTask(2)]));
      yield* f.run;
      yield* f.start(1);
      yield* f.user({ type: "task.stop", taskNumber: 1 });
      yield* f.user({
        type: "settings.update",
        patch: { modelRules: { ...rules, medium: model("newer") } },
      });
      assert.equal(yield* reasonOf(f.start(1)), "task_not_ready");
      yield* f.user({ type: "task.retry", taskNumber: 1 });
      yield* f.start(1);
      yield* f.start(2);
      assert.equal((yield* f.latest(1)).model.model, "middle");
      assert.equal((yield* f.latest(2)).model.model, "newer");
    }).pipe(Effect.provide(layerTest())),
  );

  const fail = Effect.fnUntraced(function* (
    f: Effect.Success<ReturnType<typeof openFactory>>,
    times: number,
  ) {
    for (let time = 1; time < times; time++) yield* f.tested(1, false);
    return taskIn(yield* f.tested(1, false), 1);
  });

  it.effect("goes on by itself, then asks the orchestrator, and at last the user", () =>
    Effect.gen(function* () {
      const f = yield* openFactory(planOf([planTask(1)]));
      const retry = { type: "task.retry", taskNumber: 1 } as const;
      const wakes = new Set<string>();
      yield* f.run;
      yield* f.start(1);
      yield* fail(f, 1);
      assert.equal((yield* f.latest(1)).model.model, "middle");
      yield* fail(f, 1);
      assert.equal((yield* f.latest(1)).model.model, "large");
      assert.isNull((yield* fail(f, 1)).attention);
      assert.equal((yield* f.latest(1)).model.model, "large");
      for (const _failure of [4, 5]) {
        const asked = yield* fail(f, 1);
        assert.deepInclude(asked.attention, {
          kind: "attempts_exhausted",
          audience: "orchestrator",
        });
        for (const wake of factoryWakes(yield* f.service.get(f.id))) wakes.add(wake.key);
        yield* f.orchestrator({ ...retry, note: "Try it another way." });
        yield* f.start(1);
      }
      assert.equal(wakes.size, 2);
      const asked = yield* fail(f, 1);
      assert.deepInclude(asked.attention, { kind: "attempts_exhausted", audience: "user" });
      assert.equal(asked.column, "in_progress");
      assert.equal((yield* f.latest(1)).ordinal, 6);
      assert.equal(yield* reasonOf(f.orchestrator(retry)), "user_only");
      yield* f.user({ ...retry, model: model("mine") });
      yield* f.start(1);
      assert.equal((yield* f.latest(1)).model.model, "mine");
    }).pipe(Effect.provide(layerTest())),
  );

  it.effect.each([
    ["the card's model was chosen by hand", "medium", rules, model("mine"), "mine"],
    ["there is no level above", "hard", rules, null, "large"],
    [
      "the levels above use the same model",
      "medium",
      { ...rules, hard: model("middle") },
      null,
      "middle",
    ],
  ] as const)(
    "tries again with the same model when %s",
    ([, difficulty, modelRules, cardModel, expected]) =>
      Effect.gen(function* () {
        const f = yield* openFactory(planOf([planTask(1, { difficulty })]), { modelRules });
        yield* f.user({ type: "task.edit", taskNumber: 1, patch: { cardModel } });
        yield* f.run;
        yield* f.start(1);
        assert.isNull((yield* fail(f, 2)).attention);
        const latest = yield* f.latest(1);
        assert.equal(latest.ordinal, 3);
        assert.equal(latest.model.model, expected);
      }).pipe(Effect.provide(layerTest())),
  );

  it.effect("the orchestrator names the stronger model when the level above has no rule", () =>
    Effect.gen(function* () {
      const f = yield* openFactory(planOf([planTask(1)]), {
        modelRules: { medium: model("middle"), tester: model("tester") },
      });
      yield* f.run;
      yield* f.start(1);
      assert.deepInclude((yield* fail(f, 2)).attention, {
        kind: "stronger_model_needed",
        audience: "orchestrator",
      });
      yield* f.orchestrator({ type: "task.retry", taskNumber: 1, model: model("picked") });
      yield* f.start(1);
      assert.isNull((yield* fail(f, 1)).attention);
      assert.equal((yield* f.latest(1)).model.model, "picked");
    }).pipe(Effect.provide(layerTest())),
  );

  it.effect("a task added without a model waits until something names one", () =>
    Effect.gen(function* () {
      const f = yield* openFactory(planOf([planTask(1)]), {
        modelRules: { medium: model("middle"), tester: model("tester") },
      });
      yield* f.run;
      const { number: _number, ...fields } = planTask(2, { difficulty: "hard" });
      yield* f.orchestrator({
        type: "task.add",
        task: { ...fields, stageNumber: 1, cardModel: null },
      });
      assert.equal(taskIn(yield* f.start(2), 2).attention?.kind, "model_needed");
      const named = yield* f.user({ type: "settings.update", patch: { modelRules: rules } });
      assert.isNull(taskIn(named, 2).attention);
    }).pipe(Effect.provide(layerTest())),
  );

  it.effect("the next factory of a project starts with the last one's rules", () =>
    Effect.gen(function* () {
      const f = yield* openFactory(planOf([planTask(1)]), { modelProfile: "economical" });
      yield* f.user({ type: "factory.cancel" });
      const next = yield* f.service.create(input);
      assert.deepEqual(next.factory.modelRules, rules);
      assert.equal(next.factory.modelProfile, "economical");
    }).pipe(Effect.provide(layerTest())),
  );
});

it.effect("a blocking finding rejects until it is fixed, and a minor one can become a task", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1)]), { reviewMode: "per_task" });
    yield* f.run;
    yield* f.start(1);
    yield* f.tested(1, true);
    const finding = { file: "src/a.ts", line: 4, text: "Reads the file twice." };
    const review = Effect.fnUntraced(function* (
      findings: Extract<FactoryReport, { type: "attempt.reviewed" }>["findings"],
      fixedFindings: ReadonlyArray<number>,
    ) {
      return yield* f.report({
        type: "attempt.reviewed",
        ...(yield* f.about(1)),
        summary: "see findings",
        findings,
        fixedFindings,
      });
    });
    const rejected = yield* review(
      [
        { ...finding, severity: "blocking" },
        { ...finding, severity: "minor" },
      ],
      [],
    );
    assert.equal(taskIn(rejected, 1).column, "in_progress");
    assert.equal(rejected.attempts[0]?.outcome, "review_rejected");
    yield* f.tested(1, true);
    // The reviewer says nothing about the blocking finding, so it still stands.
    const again = yield* review([], []);
    assert.equal(again.attempts[1]?.outcome, "review_rejected");
    assert.deepInclude(taskIn(again, 1).attention, {
      kind: "attempts_exhausted",
      audience: "orchestrator",
    });
    yield* f.orchestrator({ type: "task.retry", taskNumber: 1 });
    yield* f.start(1);
    yield* f.tested(1, true);
    const passed = yield* review([], [1]);
    assert.deepEqual(
      passed.findings.map((finding) => finding.status),
      ["fixed", "open"],
    );
    assert.equal((yield* f.latest(1)).phase, "merging");

    const converted = yield* f.user({
      type: "finding.convert",
      findingNumber: 2,
      difficulty: "easy",
    });
    assert.deepInclude(taskIn(converted, 2), { title: finding.text, stageNumber: 1 });
    assert.equal(
      yield* reasonOf(f.user({ type: "finding.dismiss", findingNumber: 2 })),
      "finding_missing",
    );
    // The stage now waits for the new task instead of being checked.
    assert.equal((yield* f.merged(1)).stages[0]?.status, "active");
  }).pipe(Effect.provide(layerTest())),
);

it.effect("work held back only by its review goes on once the findings are settled", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1)]), { reviewMode: "per_task" });
    yield* f.run;
    yield* f.start(1);
    for (const text of ["Races", "Trusts the file"]) {
      yield* f.tested(1, true);
      yield* f.report({
        type: "attempt.reviewed",
        ...(yield* f.about(1)),
        summary: text,
        findings: [{ file: "src/a.ts", line: null, text, severity: "blocking" }],
        fixedFindings: [],
      });
    }
    const held = yield* f.orchestrator({ type: "finding.dismiss", findingNumber: 1 });
    assert.equal(taskIn(held, 1).attention?.kind, "attempts_exhausted");
    const going = yield* f.orchestrator({
      type: "finding.convert",
      findingNumber: 2,
      difficulty: "easy",
    });
    assert.deepInclude(taskIn(going, 1), { column: "review", attention: null });
    assert.deepEqual(taskIn(going, 2).dependsOn, [1]);
    assert.deepInclude(yield* f.latest(1), { ordinal: 2, phase: "merging", outcome: null });
    const merged = yield* f.merged(1);
    assert.equal(taskIn(merged, 1).column, "done");
    assert.deepEqual(
      readyFactoryTasks(merged, 4).map((task) => task.number),
      [2],
    );
  }).pipe(Effect.provide(layerTest())),
);

it.effect("a task the user looks at waits for them and holds no place", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1, { needsHumanReview: true }), planTask(2)]), {
      maxParallelTasks: 1,
    });
    yield* f.run;
    yield* f.start(1);
    const waiting = yield* f.tested(1, true);
    assert.deepInclude(taskIn(waiting, 1).attention, { kind: "human_review" });
    assert.deepEqual(
      readyFactoryTasks(waiting, 4).map((task) => task.number),
      [2],
    );
    yield* f.user({ type: "task.sendBack", taskNumber: 1, note: "Wrong colour" });
    assert.deepInclude(yield* f.latest(1), { ordinal: 2, phase: "working" });
    yield* f.tested(1, true);
    yield* f.user({ type: "task.accept", taskNumber: 1 });
    assert.equal(taskIn(yield* f.merged(1), 1).column, "done");
  }).pipe(Effect.provide(layerTest())),
);

it.effect("conflicts and broken runs are redone without counting as failed work", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1)]));
    yield* f.run;
    yield* f.start(1);
    yield* f.tested(1, true);
    yield* f.merged(1, "src/a.ts");
    assert.deepInclude(yield* f.latest(1), { ordinal: 2, phase: "working" });
    yield* f.tested(1, true);
    assert.deepInclude(taskIn(yield* f.merged(1, "src/a.ts"), 1).attention, {
      kind: "merge_conflict",
      audience: "orchestrator",
    });
    yield* f.orchestrator({ type: "task.retry", taskNumber: 1 });
    yield* f.start(1);
    const broken = yield* f.report({
      type: "attempt.runFailed",
      ...(yield* f.about(1)),
      detail: "usage limit",
    });
    assert.equal(taskIn(broken, 1).attention?.kind, "run_failed");
    yield* f.orchestrator({ type: "task.retry", taskNumber: 1 });
    yield* f.start(1);
    yield* f.tested(1, false);
    // Only this one was a failure, so the model is still the first.
    assert.equal((yield* f.latest(1)).model.model, "middle");
  }).pipe(Effect.provide(layerTest())),
);

it.effect("editing is for waiting tasks, and a removed task frees what depended on it", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(
      planOf([planTask(1), planTask(2, { dependsOn: [1] }), planTask(3)]),
    );
    yield* f.run;
    yield* f.start(1);
    assert.equal(
      yield* reasonOf(f.user({ type: "task.edit", taskNumber: 1, patch: { title: "New" } })),
      "task_started",
    );
    const moved = yield* f.user({ type: "task.edit", taskNumber: 3, patch: { position: 0 } });
    assert.deepEqual(
      moved.tasks.toSorted((a, b) => a.position - b.position).map((task) => task.number),
      [3, 1, 2],
    );
    assert.equal(
      yield* reasonOf(f.user({ type: "task.edit", taskNumber: 3, patch: { dependsOn: [3] } })),
      "dependency_cycle",
    );
    const { ordinal } = yield* f.latest(1);
    const removed = yield* f.user({ type: "task.remove", taskNumber: 1 });
    assert.isTrue(taskIn(removed, 1).cancelled);
    assert.equal(removed.attempts[0]?.outcome, "stopped");
    assert.deepEqual(taskIn(removed, 2).dependsOn, []);
    // The worker's result arrives after the task is gone.
    assert.equal(
      yield* reasonOf(
        f.report({
          type: "attempt.worked",
          taskNumber: 1,
          ordinal,
          summary: "done",
          result: { commitSha: "work" },
        }),
      ),
      "attempt_moved_on",
    );
    const deleted = yield* f.user({ type: "task.remove", taskNumber: 3 });
    assert.isUndefined(taskIn(deleted, 3));
    // Number 3 stays used.
    const { number: _number, ...fields } = planTask(9);
    const added = yield* f.user({
      type: "task.add",
      task: { ...fields, stageNumber: 1, cardModel: null },
    });
    assert.deepEqual(
      added.tasks.map((task) => task.number),
      [1, 2, 4],
    );
    assert.deepEqual(yield* f.service.get(f.id), added);
  }).pipe(Effect.provide(layerTest())),
);

it.effect("a failed stage waits for a fix or a recheck, and an old verdict is not taken", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1)]), { reviewMode: "per_stage" });
    yield* f.run;
    yield* f.start(1);
    yield* f.tested(1, true);
    yield* f.merged(1);
    const checked = (check: number, passed: boolean) =>
      f.report({ type: "stage.checked", stageNumber: 1, check, passed, summary: "build" });
    const failed = yield* checked(1, false);
    assert.deepInclude(failed.stages[0], { status: "active", problem: "build" });
    yield* f.orchestrator({ type: "stage.recheck", stageNumber: 1 });
    assert.equal(yield* reasonOf(checked(1, true)), "attempt_moved_on");
    assert.equal((yield* checked(2, true)).stages[0]?.status, "reviewing");
    const reviewed = (check: number, fixedFindings: ReadonlyArray<number>, blocking: boolean) =>
      f.report({
        type: "stage.reviewed",
        stageNumber: 1,
        check,
        summary: "see findings",
        fixedFindings,
        findings: blocking
          ? [{ file: "a.ts", line: null, text: "Unsafe", severity: "blocking" }]
          : [],
      });
    assert.equal((yield* reviewed(2, [], true)).stages[0]?.status, "active");
    // Turning the finding into a task takes the stage up again; doing it checks the stage anew.
    yield* f.user({ type: "finding.convert", findingNumber: 1, difficulty: "easy" });
    yield* f.start(2);
    yield* f.tested(2, true);
    assert.deepInclude((yield* f.merged(2)).stages[0], { status: "checking", check: 3 });
    yield* checked(3, true);
    assert.equal((yield* reviewed(3, [], false)).factory.status, "completed");
  }).pipe(Effect.provide(layerTest())),
);

it.effect("a refused change stores and announces nothing", () =>
  Effect.gen(function* () {
    const f = yield* openFactory(planOf([planTask(1)]));
    const before = yield* f.service.get(f.id);
    const events = yield* f.service.events(f.id);
    yield* Effect.scoped(
      Effect.gen(function* () {
        const told = yield* PubSub.subscribe(f.service.changes);
        for (const patch of [
          { autonomy: "run_to_end" },
          { reviewMode: "off" },
          { costLimitUsd: 5 },
        ] as const) {
          assert.equal(
            yield* reasonOf(f.orchestrator({ type: "settings.update", patch })),
            "user_only",
          );
        }
        assert.equal(yield* PubSub.remaining(told), 0);
        yield* f.run;
        assert.equal(yield* PubSub.take(told), f.id satisfies FactoryId);
      }),
    );
    const after = yield* f.service.events(f.id);
    assert.deepEqual(after.slice(0, events.length), events);
    assert.equal(before.factory.status, "planning");
  }).pipe(Effect.provide(layerTest())),
);
