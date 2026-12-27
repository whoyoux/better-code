import {
  type FactoryId,
  type FactoryThreadUsage,
  factoryCost,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@better-code/contracts";
import type { UsageRecord } from "@better-code/provider-core/server/usage";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import Migration0135 from "../persistence/Migrations/135_Factories.ts";
import * as ServerSettings from "../serverSettings.ts";
import { createOverrideRateTable, priceUsage } from "../usage/usagePricing.ts";
import * as UsageService from "../usage/UsageService.ts";
import * as FactoryService from "./FactoryService.ts";
import * as FactoryStore from "./FactoryStore.ts";
import * as FactoryUsage from "./FactoryUsage.ts";

interface FakeThread {
  readonly runs: Array<Partial<OrchestrationV2Run>>;
  readonly turns: Array<Partial<OrchestrationV2ProviderTurn>>;
  readonly driver: string;
  readonly acpCost?: { readonly amount: number; readonly currency: string };
  readonly children: Array<ThreadId>;
}

/** Threads and provider history as the test sets them. A thread's native session has its name. */
class World extends Context.Service<
  World,
  {
    readonly threads: Map<string, FakeThread>;
    readonly records: Array<UsageRecord>;
    readonly unfinished: Array<{ readonly sessionId: string; readonly timestampMs: number }>;
    readonly history: { status: UsageService.SessionUsage["status"] };
    readonly asked: Array<ReadonlyArray<string>>;
  }
>()("better-code/factory/FactoryUsage.test/World") {}

const kilo = ProviderInstanceId.make("kilo");
const orchestrator = ThreadId.make("orchestrator");
const rates = new Map(
  createOverrideRateTable({
    listed: { inputCostPerMillionTokens: 1_000, outputCostPerMillionTokens: 2_000 },
  }),
);
rates.set("cached", {
  ...rates.get("listed")!,
  cacheCreationCostPerToken: 0.001_25,
  cacheCreation1hCostPerToken: 0.002,
});

const layerWorld = Layer.effectContext(
  Effect.gen(function* () {
    const world = World.of({
      threads: new Map(),
      records: [],
      unfinished: [],
      history: { status: "read" },
      asked: [],
    });
    const price = (records: ReadonlyArray<UsageRecord>) =>
      records.map((record) => ({ ...record, ...priceUsage(new Map(), record, rates) }));
    const usage = Layer.mock(UsageService.UsageService)({
      price: (records) => Effect.sync(() => price(records)),
      readSessions: ({ sessionIds }) =>
        Effect.sync((): UsageService.SessionUsage => {
          world.asked.push(sessionIds.toSorted());
          const { status } = world.history;
          if (status !== "read") return { status };
          const records = world.records.filter((record) => sessionIds.includes(record.sessionId));
          return {
            status,
            found: new Set(records.map((record) => record.sessionId)),
            unfinished: world.unfinished,
            records: price(records),
          };
        }),
    });
    const projections = Layer.mock(ProjectionStore.ProjectionStoreV2)({
      getThreadRecords: (threadId) => {
        const thread = world.threads.get(threadId);
        if (thread === undefined) {
          return Effect.fail(new ProjectionStore.ProjectionStoreThreadNotFoundError({ threadId }));
        }
        return Effect.succeed({
          runs: thread.runs,
          providerTurns: thread.turns,
          providerThreads: [
            {
              id: threadId,
              appThreadId: threadId,
              driver: thread.driver,
              providerInstanceId: kilo,
              nativeThreadRef: { nativeId: threadId },
              forkedFrom: null,
              contextUsage: thread.acpCost === undefined ? null : { cost: thread.acpCost },
              createdAt: DateTime.makeUnsafe(1_000),
            },
          ],
        } as never);
      },
      listAppOwnedChildThreadIds: (threadId) =>
        Effect.sync(() => world.threads.get(threadId)?.children ?? []),
    });
    return Context.merge(World.context(world), yield* Layer.build(Layer.merge(usage, projections)));
  }),
);

const layerTest = FactoryUsage.layer.pipe(
  Layer.provideMerge(FactoryService.layer),
  Layer.provideMerge(FactoryStore.layer),
  Layer.provide(Layer.effectDiscard(Migration0135)),
  Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
  Layer.provideMerge(layerWorld),
  Layer.provideMerge(ServerSettings.layerTest({ factoryEnabled: true })),
  Layer.provideMerge(NodeCrypto.layer),
);

const setup = Effect.gen(function* () {
  yield* TestClock.setTime(1_000);
  const world = yield* World;
  const service = yield* FactoryService.FactoryService;
  const usage = yield* FactoryUsage.FactoryUsage;
  const thread = (
    id: string,
    options: Partial<FakeThread> & { readonly startedAtMs?: number } = {},
  ) => {
    const { startedAtMs = 1_000, ...rest } = options;
    world.threads.set(id, {
      driver: "acpRegistry",
      turns: [],
      children: [],
      runs: [
        {
          id: RunId.make(`${id}-run`),
          userMessageId: `${id}-message` as never,
          providerThreadId: id as never,
          modelSelection: { instanceId: kilo, model: "asked" },
          status: "running",
          requestedAt: DateTime.makeUnsafe(startedAtMs),
          startedAt: DateTime.makeUnsafe(startedAtMs),
          completedAt: null,
        },
      ],
      ...rest,
    });
  };
  const finish = (id: string, atMs: number) => {
    const { runs } = world.threads.get(id)!;
    runs[runs.length - 1] = {
      ...runs.at(-1),
      status: "completed",
      completedAt: DateTime.makeUnsafe(atMs),
    };
  };
  const spend = (
    sessionId: string,
    model: string,
    reportedCostUsd: number | null,
    timestampMs = 2_000,
  ) =>
    world.records.push({
      provider: "kilo",
      sessionId,
      model,
      reportedCostUsd,
      timestampMs,
      dedupeKey: `${world.records.length}`,
      speed: "standard",
      totals: {
        uncachedInputTokens: 10,
        cachedInputTokens: 0,
        cacheCreationTokens: 0,
        outputTokens: 1,
        reasoningTokens: 0,
      },
    });
  const { factory } = yield* service.create({
    projectId: ProjectId.make("project"),
    orchestratorThreadId: orchestrator,
    title: "Factory",
    goal: "Goal",
  });
  const id: FactoryId = factory.id;
  const task = (number: number) => ({
    number,
    title: `Task ${number}`,
    description: "",
    acceptanceCriteria: ["It works"],
    dependsOn: [],
    difficulty: "easy" as const,
    needsHumanReview: false,
    orchestratorPick: { selection: { instanceId: kilo, model: "asked" }, reason: "" },
  });
  yield* service.command(id, "user", {
    type: "settings.update",
    patch: {
      checkerPicks: {
        tester: { instanceId: kilo, model: "asked" },
        reviewer: { instanceId: kilo, model: "asked" },
      },
    },
  });
  yield* service.command(id, "orchestrator", {
    type: "plan.save",
    plan: { stages: [{ title: "Stage", goal: "", tasks: [task(1), task(2)] }] },
  });
  yield* service.command(id, "user", { type: "factory.start" });
  yield* service.report(id, {
    type: "factory.workspace",
    workspace: {
      branch: "factory",
      worktreePath: "/tmp/f",
      baseBranch: "main",
      baseCommit: "a",
      headCommit: "a",
    },
  });
  const work = Effect.fnUntraced(function* (taskNumber: number, ordinal: number, thread: string) {
    yield* service.report(id, { type: "task.start", taskNumber });
    yield* service.report(id, {
      type: "attempt.thread",
      taskNumber,
      ordinal,
      role: "worker",
      threadId: ThreadId.make(thread),
    });
  });
  const collect = usage.collect(id).pipe(Effect.andThen(usage.get(id)));
  thread("orchestrator");
  return { world, service, usage, id, thread, finish, spend, work, collect };
});

const dollars = (usage: ReadonlyArray<FactoryThreadUsage>) => {
  const { amounts } = factoryCost(usage);
  return Object.fromEntries(
    amounts.map(({ amount, currency }) => [currency, Number(amount.toFixed(9))]),
  );
};
const ofTask = (usage: ReadonlyArray<FactoryThreadUsage>, taskNumber: number | null) =>
  usage.filter((thread) => thread.taskNumber === taskNumber);

const test = <E>(name: string, effect: Effect.Effect<void, E, Layer.Success<typeof layerTest>>) =>
  it.effect(name, () => effect.pipe(Effect.provide(layerTest)));

describe("FactoryUsage", () => {
  test(
    "adds up every agent and delegated task, and rereading changes nothing",
    Effect.gen(function* () {
      const { collect, spend, thread, work, world } = yield* setup;
      yield* work(1, 1, "worker-1");
      yield* work(2, 1, "worker-2");
      thread("worker-1", { children: [ThreadId.make("helper")] });
      thread("worker-2");
      thread("helper");
      spend("orchestrator", "big", 0.4);
      spend("worker-1", "small", 0.1);
      spend("worker-1", "routed", 0.2);
      spend("helper", "small", 0.05);
      spend("worker-2", "free", 0);

      const usage = yield* collect;
      assert.deepEqual(dollars(usage), { USD: 0.75 });
      // The parts are the same rows, so they cannot disagree with the total.
      assert.deepEqual(dollars(ofTask(usage, null)), { USD: 0.4 });
      assert.deepEqual(dollars(ofTask(usage, 1)), { USD: 0.35 });
      assert.deepEqual(dollars(ofTask(usage, 2)), { USD: 0 });
      const { atLeast, approximate } = factoryCost(usage);
      assert.deepEqual([atLeast, approximate], [false, false]);
      assert.deepEqual(
        usage
          .find(({ threadId }) => threadId === "worker-1")
          ?.rows.map(({ model, amount, attempt }) => [model, amount, attempt]),
        [
          ["small", 0.1, 1],
          ["routed", 0.2, 1],
        ],
      );

      assert.deepEqual(dollars(yield* collect), { USD: 0.75 });
      spend("worker-1", "small", 0.1);
      assert.deepEqual(dollars(yield* collect), { USD: 0.85 });
      // A deleted thread keeps what it cost.
      world.threads.delete("worker-2");
      world.threads.delete("helper");
      assert.deepEqual(dollars(yield* collect), { USD: 0.85 });
    }),
  );

  test(
    "splits a continued session between its attempts, and keeps a cancelled task",
    Effect.gen(function* () {
      const { collect, id, service, spend, thread, work } = yield* setup;
      yield* work(1, 1, "worker");
      thread("worker");
      spend("worker", "small", 0.1, 1_500);
      yield* TestClock.setTime(2_000);
      yield* service.command(id, "user", { type: "task.stop", taskNumber: 1 });
      yield* service.command(id, "user", { type: "task.retry", taskNumber: 1 });
      yield* work(1, 2, "worker");
      spend("worker", "small", 0.3, 2_500);
      yield* service.command(id, "user", { type: "task.remove", taskNumber: 1 });

      const [worker] = ofTask(yield* collect, 1);
      assert.deepEqual(
        worker?.rows.map(({ attempt, amount }) => [attempt, amount]),
        [
          [1, 0.1],
          [2, 0.3],
        ],
      );
    }),
  );

  test(
    "counts the orchestrator from the start of the factory to its final report",
    Effect.gen(function* () {
      const { collect, finish, id, service, spend, world } = yield* setup;
      spend("orchestrator", "big", 5, 500);
      spend("orchestrator", "big", 0.1, 1_500);
      finish("orchestrator", 1_600);
      yield* TestClock.setTime(2_000);
      yield* service.command(id, "user", { type: "factory.cancel" });
      const { runs } = world.threads.get("orchestrator")!;
      runs.push(
        {
          ...runs[0],
          id: RunId.make("report"),
          userMessageId: `factory-wake:${id}:completed` as never,
          startedAt: DateTime.makeUnsafe(2_100),
          completedAt: DateTime.makeUnsafe(2_500),
        },
        {
          ...runs[0],
          id: RunId.make("later"),
          startedAt: DateTime.makeUnsafe(3_000),
          completedAt: DateTime.makeUnsafe(3_500),
        },
      );
      spend("orchestrator", "big", 0.2, 2_400);
      spend("orchestrator", "big", 7, 3_400);
      assert.deepEqual(dollars(yield* collect), { USD: 0.3 });
    }),
  );

  test(
    "never shows a missing price or a cut-off reply as free",
    Effect.gen(function* () {
      const { collect, finish, spend, thread, work, world } = yield* setup;
      yield* work(1, 1, "worker");
      thread("worker");
      spend("worker", "listed", null);
      const [listed] = ofTask(yield* collect, 1);
      assert.deepEqual(factoryCost([listed!]), {
        amounts: [{ currency: "USD", amount: 0.012 }],
        atLeast: false,
        approximate: true,
      });
      spend("worker", "unknown", null);
      const priced = factoryCost(ofTask(yield* collect, 1));
      assert.deepEqual([priced.atLeast, priced.amounts[0]?.amount], [true, 0.012]);

      yield* work(2, 1, "cut");
      thread("cut");
      spend("cut", "small", 0.1);
      world.unfinished.push({ sessionId: "cut", timestampMs: 2_500 });
      // Still running, so the last reply is not lost yet.
      assert.equal(ofTask(yield* collect, 2)[0]?.gap, null);
      finish("cut", 3_000);
      assert.equal(ofTask(yield* collect, 2)[0]?.gap, "interrupted");
    }),
  );

  test(
    "takes one source per session: a better one replaces the last, a worse one never does",
    Effect.gen(function* () {
      const { collect, spend, thread, work, world } = yield* setup;
      yield* work(1, 1, "worker");
      thread("worker", { acpCost: { amount: 0.5, currency: "EUR" } });
      world.history.status = "access_needed";
      const [reported] = ofTask(yield* collect, 1);
      assert.deepEqual(dollars([reported!]), { EUR: 0.5 });
      assert.deepEqual([reported?.source, reported?.gap], ["session", "access_needed"]);

      world.history.status = "read";
      spend("worker", "small", 0.6);
      const [read] = ofTask(yield* collect, 1);
      assert.deepEqual(dollars([read!]), { USD: 0.6 });
      assert.deepEqual([read?.source, read?.gap], ["history", null]);

      world.history.status = "unreadable";
      const [kept] = ofTask(yield* collect, 1);
      assert.deepEqual(dollars([kept!]), { USD: 0.6 });
      assert.equal(kept?.gap, "no_data");
    }),
  );

  test(
    "estimates from turns when a provider reports nothing better",
    Effect.gen(function* () {
      const { collect, thread, work, world } = yield* setup;
      world.history.status = "unsupported";
      yield* work(1, 1, "worker");
      thread("worker", {
        driver: "codex",
        turns: [
          {
            providerThreadId: "worker" as never,
            status: "completed",
            completedAt: DateTime.makeUnsafe(2_000),
            model: "listed",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              hasSubagents: false,
              inputTokens: 100,
              cachedInputTokens: 60,
              outputTokens: 10,
            },
          },
        ],
      });
      const [worker] = ofTask(yield* collect, 1);
      assert.equal(worker?.source, "turns");
      assert.equal(worker?.gap, null);
      assert.equal(worker?.rows[0]?.tokens?.uncachedInputTokens, 40);
      assert.isTrue(factoryCost([worker!]).approximate);
    }),
  );

  test(
    "prices hour-long cache writes and takes a turn without other work as complete",
    Effect.gen(function* () {
      const { collect, thread, work, world } = yield* setup;
      world.history.status = "unsupported";
      yield* work(1, 1, "worker");
      thread("worker", {
        driver: "claudeAgent",
        turns: [
          {
            providerThreadId: "worker" as never,
            status: "completed",
            completedAt: DateTime.makeUnsafe(2_000),
            model: "cached",
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              hasSubagents: false,
              inputTokens: 100,
              cacheCreationTokens: 100,
              cacheCreation1hTokens: 60,
              outputTokens: 0,
              otherUsage: { inputTokens: 0, outputTokens: 0 },
            },
          },
        ],
      });
      const [worker] = ofTask(yield* collect, 1);
      assert.equal(worker?.gap, null);
      // 40 at 1.25 and 60 at 2 dollars per thousand.
      assert.closeTo(worker?.rows[0]?.amount ?? 0, 0.17, 1e-9);
    }),
  );

  test(
    "stops reading a thread some time after its last turn",
    Effect.gen(function* () {
      const { collect, finish, spend, thread, work, world } = yield* setup;
      yield* work(1, 1, "worker");
      thread("worker");
      spend("worker", "small", 0.1);
      finish("worker", 2_000);
      yield* TestClock.setTime(3_000);
      yield* collect;
      // A subagent in the background may still have been going on.
      spend("worker", "small", 0.1);
      yield* TestClock.adjust(Duration.minutes(11));
      assert.deepEqual(dollars(ofTask(yield* collect, 1)), { USD: 0.2 });
      world.asked.length = 0;
      yield* collect;
      assert.deepEqual(world.asked, [["orchestrator"]]);
    }),
  );

  test(
    "names the models that no cost limit can count",
    Effect.gen(function* () {
      const usage = yield* FactoryUsage.FactoryUsage;
      const on = (instanceId: string, model: string) => ({
        instanceId: ProviderInstanceId.make(instanceId),
        model,
      });
      // Kilo has no price list here because it reports what it cost.
      const selections = [on("codex", "listed"), on("codex", "new"), on("kilo", "new-at-kilo")];
      assert.deepEqual(yield* usage.unpriced([...selections, ...selections]), ["new"]);
    }),
  );
});
