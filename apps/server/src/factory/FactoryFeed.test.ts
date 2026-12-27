import {
  applyFactoriesUpdate,
  applyFactoryViewUpdate,
  type FactoriesUpdate,
  type FactoryId,
  type FactoryPlanInput,
  type FactoryView,
  type FactoryViewUpdate,
  type ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@better-code/contracts";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import Migration0135 from "../persistence/Migrations/135_Factories.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FactoryCheckouts from "./FactoryCheckouts.ts";
import * as FactoryFeed from "./FactoryFeed.ts";
import * as FactoryService from "./FactoryService.ts";
import * as FactoryStore from "./FactoryStore.ts";
import * as FactoryUsage from "./FactoryUsage.ts";

const kilo = ProviderInstanceId.make("kilo");
const model = (name: string): ModelSelection => ({ instanceId: kilo, model: name });
const input = {
  projectId: ProjectId.make("project"),
  orchestratorThreadId: ThreadId.make("orchestrator"),
  title: "Invoices",
  goal: "Export invoices to PDF",
};
const plan = (...numbers: ReadonlyArray<number>): FactoryPlanInput => ({
  stages: [
    {
      title: "Stage",
      goal: "",
      tasks: numbers.map((number) => ({
        number,
        title: `Task ${number}`,
        description: "",
        acceptanceCriteria: ["Works"],
        dependsOn: [],
        difficulty: "easy",
        needsHumanReview: false,
        orchestratorPick: null,
      })),
    },
  ],
});

const layerUsage = Layer.effect(
  FactoryUsage.FactoryUsage,
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<FactoryId>();
    return FactoryUsage.FactoryUsage.of({
      changes,
      get: () => Effect.succeed([]),
      collect: () => Effect.void,
      unpriced: (selections) => Effect.succeed(selections.map(({ model }) => model)),
      start: Effect.void,
    });
  }),
);
const layerTest = FactoryFeed.layer.pipe(
  Layer.provideMerge(Layer.merge(FactoryService.layer, layerUsage)),
  Layer.provide(FactoryStore.layer),
  Layer.provide(
    Layer.merge(
      Layer.mock(FactoryCheckouts.FactoryCheckouts)({ deliver: () => Effect.succeed("/project") }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(null),
      }),
    ),
  ),
  Layer.provide(Layer.effectDiscard(Migration0135)),
  Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
  Layer.provide(
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([
        {
          instanceId: kilo,
          enabled: true,
          models: [{ slug: "small" }],
        } as unknown as ServerProvider,
      ]),
    }),
  ),
  Layer.provide(
    ServerSettings.layerTest({
      factoryEnabled: true,
      providerInstances: {
        [kilo]: { driver: ProviderDriverKind.make("acpRegistry"), enabled: true, config: {} },
      },
    }),
  ),
  Layer.provide(NodeCrypto.layer),
);

/** Frames of a stream, one at a time as a client would get them. */
const follow = Effect.fnUntraced(function* <A, E>(stream: Stream.Stream<A, E>) {
  const frames = yield* Queue.unbounded<A>();
  yield* Effect.forkScoped(Stream.runForEach(stream, (frame) => Queue.offer(frames, frame)));
  return Queue.take(frames);
});

it.layer(layerTest)("FactoryFeed", (it) => {
  it.effect("sends the whole factory once, then only what changed", () =>
    Effect.gen(function* () {
      const factories = yield* FactoryService.FactoryService;
      const feed = yield* FactoryFeed.FactoryFeed;
      const { factory } = yield* factories.create({
        ...input,
        orchestratorThreadId: ThreadId.make("view"),
      });
      yield* factories.command(factory.id, "orchestrator", { type: "plan.save", plan: plan(1, 2) });

      const next = yield* follow<FactoryViewUpdate, unknown>(feed.watch(factory.id));
      const first = yield* next;
      assert.isTrue(first.reset);
      assert.lengthOf(first.tasks, 2);
      assert.deepEqual(first.startProblem, { reason: "model_missing", taskNumbers: [1, 2] });

      yield* feed.command(factory.id, {
        type: "task.edit",
        taskNumber: 2,
        patch: { cardModel: model("small") },
      });
      const second = yield* next;
      assert.isFalse(second.reset);
      assert.deepEqual(
        second.tasks.map(({ number }) => number),
        [2],
      );
      assert.lengthOf(second.stages, 0);

      yield* feed.command(factory.id, { type: "task.remove", taskNumber: 1 });
      const held = [first, second, yield* next].reduce<FactoryView | undefined>(
        applyFactoryViewUpdate,
        undefined,
      );
      assert.deepEqual(held, {
        ...(yield* factories.get(factory.id)),
        usage: [],
        startProblem: { reason: "model_missing", taskNumbers: [] },
        unpricedModels: ["small"],
      });
    }),
  );

  it.effect("sends the past of a factory once, then each event as it happens", () =>
    Effect.gen(function* () {
      const factories = yield* FactoryService.FactoryService;
      const feed = yield* FactoryFeed.FactoryFeed;
      const { factory } = yield* factories.create({
        ...input,
        orchestratorThreadId: ThreadId.make("timeline"),
      });
      yield* factories.command(factory.id, "orchestrator", { type: "plan.save", plan: plan(1) });
      const next = yield* follow(feed.timeline(factory.id));
      const kinds = Effect.map(next, (events) => events.map(({ kind }) => kind));
      assert.deepEqual(yield* kinds, ["factory_created", "plan_saved"]);

      // A merge is told after the factory has ended too.
      yield* feed.command(factory.id, { type: "factory.cancel" });
      assert.deepEqual(yield* kinds, ["factory_cancelled"]);
      assert.equal(yield* feed.merge(factory.id), "/project");
      assert.deepEqual(yield* kinds, ["factory_merged"]);
      assert.isNotNull((yield* factories.get(factory.id)).factory.mergedAt);
    }),
  );

  it.effect("lists factories, and drops one whose thread is gone", () =>
    Effect.gen(function* () {
      const factories = yield* FactoryService.FactoryService;
      const feed = yield* FactoryFeed.FactoryFeed;
      const next = yield* follow<FactoriesUpdate, never>(feed.watchAll);
      const first = yield* next;
      const { factory } = yield* factories.create({
        ...input,
        orchestratorThreadId: ThreadId.make("list"),
      });
      const created = yield* next;
      yield* factories.command(factory.id, "orchestrator", { type: "plan.save", plan: plan(1) });
      const planned = yield* next;
      const rows = [first, created, planned].reduce(applyFactoriesUpdate, []);
      const row = rows.find(({ id }) => id === factory.id);
      assert.deepEqual([row?.doneTasks, row?.totalTasks, row?.waiting], [0, 1, 1]);

      yield* factories.remove(factory.id);
      // Cancelling it on the way shows first.
      const cancelled = yield* next;
      const gone = cancelled.removed.length > 0 ? cancelled : yield* next;
      assert.deepEqual(gone.removed, [factory.id]);
      assert.equal((yield* factories.get(factory.id)).factory.status, "cancelled");
      assert.isTrue(Option.isNone(yield* factories.forThread(ThreadId.make("list"))));
    }),
  );

  it.effect("refuses a model that does not run in the project", () =>
    Effect.gen(function* () {
      const factories = yield* FactoryService.FactoryService;
      const feed = yield* FactoryFeed.FactoryFeed;
      const { factory } = yield* factories.create({
        ...input,
        orchestratorThreadId: ThreadId.make("models"),
      });
      const setRules = (easy: ModelSelection) =>
        feed.command(factory.id, { type: "settings.update", patch: { modelRules: { easy } } });
      const refused = yield* setRules(model("gone")).pipe(Effect.flip);
      assert.equal(refused._tag, "FactoryModelUnavailableError");
      yield* setRules(model("small"));
      assert.deepEqual((yield* factories.get(factory.id)).factory.modelRules, {
        easy: model("small"),
      });
    }),
  );

  it.effect("starts one factory with its thread, and none when the thread fails", () =>
    Effect.gen(function* () {
      const factories = yield* FactoryService.FactoryService;
      const feed = yield* FactoryFeed.FactoryFeed;
      const orchestratorThreadId = ThreadId.make("launch");
      const existing = factories.forThread(orchestratorThreadId);
      const launch = <A, E>(thread: Effect.Effect<A, E>) =>
        feed.launch({ ...input, orchestratorThreadId }, thread);

      assert.equal(yield* launch(Effect.fail("no thread")).pipe(Effect.flip), "no thread");
      assert.isTrue(Option.isNone(yield* existing));

      // The factory is there before the thread's first turn.
      const seen = yield* launch(existing);
      assert.isTrue(Option.isSome(seen));
      assert.deepEqual(yield* launch(existing), seen);
    }),
  );
});
