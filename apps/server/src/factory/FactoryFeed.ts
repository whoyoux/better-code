import {
  type FactoriesUpdate,
  type FactoryActionError,
  type FactoryCommand,
  factoryCost,
  type FactoryCreateInput,
  type FactoryId,
  type FactoryMergeError,
  FactoryModelUnavailableError,
  type FactoryNotFoundError,
  type FactorySnapshot,
  type FactorySummary,
  type FactoryTimelineUpdate,
  type FactoryView,
  factoryViewUpdate,
  type FactoryViewUpdate,
  factoryWaiting,
  isProviderAvailable,
  type ModelSelection,
  type ProjectId,
  resolveFactoryCheckerModel,
  resolveFactoryTaskModel,
  type ServerSettingsError,
} from "@better-code/contracts";
import { resolveProjectProviderInstanceEnabled } from "@better-code/contracts/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as FactoryCheckouts from "./FactoryCheckouts.ts";
import * as FactoryService from "./FactoryService.ts";
import { factoryStartProblem } from "./factoryTransitions.ts";
import * as FactoryUsage from "./FactoryUsage.ts";

/** What the app's own screens see of factories and do to them. */
export class FactoryFeed extends Context.Service<
  FactoryFeed,
  {
    /** Every factory's row now, then the rows that change. */
    readonly watchAll: Stream.Stream<FactoriesUpdate>;
    /** The whole factory now, then what changes of it. */
    readonly watch: (
      factoryId: FactoryId,
    ) => Stream.Stream<FactoryViewUpdate, FactoryNotFoundError>;
    /** Every event of the factory now, then each new one. */
    readonly timeline: (
      factoryId: FactoryId,
    ) => Stream.Stream<FactoryTimelineUpdate, FactoryNotFoundError>;
    /** Merges the result into the branch the factory started from, and tells in which checkout. */
    readonly merge: (
      factoryId: FactoryId,
    ) => Effect.Effect<string, FactoryMergeError | FactoryNotFoundError | ServerSettingsError>;
    /** Applies what the user did, once every model it names is known to run in the project. */
    readonly command: (
      factoryId: FactoryId,
      command: FactoryCommand,
    ) => Effect.Effect<
      void,
      FactoryActionError | FactoryModelUnavailableError | FactoryNotFoundError | ServerSettingsError
    >;
    /**
     * Launches the thread that orchestrates a new factory. The factory comes first: an agent lists
     * its tools when its session starts. A retry of an accepted launch finds the same factory.
     */
    readonly launch: <A, E, R>(
      input: FactoryCreateInput,
      thread: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | FactoryActionError | ServerSettingsError, R>;
  }
>()("better-code/factory/FactoryFeed") {}

function modelsOf(command: FactoryCommand): ReadonlyArray<ModelSelection | null | undefined> {
  switch (command.type) {
    case "settings.update":
      return Object.values(command.patch.modelRules ?? {});
    case "task.add":
      return [command.task.cardModel];
    case "task.edit":
      return [command.patch.cardModel];
    case "task.retry":
      return [command.model];
    default:
      return [];
  }
}

/** Every model the plan would use as it stands. */
function chosenModels({ factory, tasks }: FactorySnapshot): ReadonlyArray<ModelSelection> {
  return [
    ...tasks
      .filter(({ cancelled, column }) => !cancelled && column !== "done")
      .map((task) => resolveFactoryTaskModel(factory, task)?.selection),
    resolveFactoryCheckerModel(factory, "tester"),
    factory.reviewMode === "off" ? null : resolveFactoryCheckerModel(factory, "reviewer"),
  ].filter((selection) => selection !== null && selection !== undefined);
}

const make = Effect.gen(function* () {
  const factories = yield* FactoryService.FactoryService;
  const usage = yield* FactoryUsage.FactoryUsage;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const checkouts = yield* FactoryCheckouts.FactoryCheckouts;
  const threads = yield* ThreadManagement.ThreadManagementService;

  /** Taken before the first read, so nothing falls between the two. */
  const subscribe = Effect.gen(function* () {
    const states = yield* PubSub.subscribe(factories.changes);
    const costs = yield* PubSub.subscribe(usage.changes);
    return Stream.merge(Stream.fromSubscription(states), Stream.fromSubscription(costs));
  });

  const summaryOf = Effect.fn("FactoryFeed.summary")(function* (factoryId: FactoryId) {
    const snapshot = yield* factories.get(factoryId);
    const { factory } = snapshot;
    const tasks = snapshot.tasks.filter(({ cancelled }) => !cancelled);
    const summary: FactorySummary = {
      id: factory.id,
      projectId: factory.projectId,
      orchestratorThreadId: factory.orchestratorThreadId,
      title: factory.title,
      status: factory.status,
      createdAt: factory.createdAt,
      endedAt: factory.endedAt,
      doneTasks: tasks.filter(({ column }) => column === "done").length,
      totalTasks: tasks.length,
      waiting: factoryWaiting(snapshot).length,
      cost: factoryCost(yield* usage.get(factoryId)),
    };
    return summary;
  });

  const watchAll = Stream.unwrap(
    Effect.gen(function* () {
      const changed = yield* subscribe;
      const summaries = yield* Effect.forEach(yield* factories.all, ({ id }) => summaryOf(id));
      const held = new Map(summaries.map((summary) => [summary.id, summary]));
      const next = Effect.fnUntraced(function* (id: FactoryId) {
        if (yield* factories.isRemoved(id)) {
          return held.delete(id) ? { reset: false, factories: [], removed: [id] } : null;
        }
        const summary = yield* summaryOf(id);
        if (Equal.equals(held.get(id), summary)) return null;
        held.set(id, summary);
        return { reset: false, factories: [summary], removed: [] };
      });
      return Stream.concat(
        Stream.make<[FactoriesUpdate]>({ reset: true, factories: summaries, removed: [] }),
        changed.pipe(
          Stream.mapEffect(next),
          Stream.filter((update) => update !== null),
        ),
      );
    }),
    // A stored factory is never erased, only left out of the lists.
  ).pipe(Stream.orDie);

  const viewOf = Effect.fn("FactoryFeed.view")(function* (factoryId: FactoryId) {
    const snapshot = yield* factories.get(factoryId);
    const problem = factoryStartProblem(snapshot);
    const view: FactoryView = {
      ...snapshot,
      usage: yield* usage.get(factoryId),
      startProblem:
        problem === null ? null : { reason: problem.reason, taskNumbers: problem.taskNumbers },
      unpricedModels:
        snapshot.factory.endedAt === null ? yield* usage.unpriced(chosenModels(snapshot)) : [],
    };
    return view;
  });

  const checkModel = Effect.fnUntraced(function* (projectId: ProjectId, selection: ModelSelection) {
    const provider = (yield* providers.getProviders).find(
      ({ instanceId }) => instanceId === selection.instanceId,
    );
    const runs =
      provider !== undefined &&
      provider.enabled &&
      isProviderAvailable(provider) &&
      provider.models.some(({ slug }) => slug === selection.model) &&
      resolveProjectProviderInstanceEnabled(
        yield* settings.getSettings,
        projectId,
        selection.instanceId,
      );
    if (!runs) return yield* new FactoryModelUnavailableError({ model: selection.model });
  });

  return FactoryFeed.of({
    watchAll,
    watch: (factoryId) =>
      Stream.unwrap(
        Effect.map(subscribe, (changed) =>
          Stream.concat(
            Stream.make(factoryId),
            changed.pipe(Stream.filter((id) => id === factoryId)),
          ),
        ),
      ).pipe(
        // A client that is behind needs only the latest state.
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.mapEffect(viewOf),
        Stream.mapAccum(
          (): FactoryView | null => null,
          (held, view) => [view, [factoryViewUpdate(held, view, Equal.equals)]] as const,
        ),
      ),
    timeline: (factoryId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const changes = yield* PubSub.subscribe(factories.changes);
          yield* factories.get(factoryId);
          return Stream.concat(
            Stream.make(factoryId),
            Stream.fromSubscription(changes).pipe(Stream.filter((id) => id === factoryId)),
          );
        }),
      ).pipe(
        Stream.mapAccumEffect(
          () => 0,
          (since, id) =>
            factories
              .events(id, since)
              .pipe(
                Effect.map(
                  (events) =>
                    [
                      events.at(-1)?.sequence ?? since,
                      events.length === 0 ? [] : [events],
                    ] as const,
                ),
              ),
        ),
      ),
    merge: Effect.fn("FactoryFeed.merge")(function* (factoryId) {
      const { factory } = yield* factories.get(factoryId);
      const shell = yield* threads
        .getThreadShell(factory.orchestratorThreadId)
        .pipe(Effect.orElseSucceed(() => null));
      const cwd = yield* checkouts.deliver(factory, shell?.worktreePath ?? null);
      yield* (
        factories
          .report(factoryId, { type: "factory.merged" })
          // This report is never refused.
          .pipe(Effect.catchTags({ FactoryActionError: Effect.die }))
      );
      return cwd;
    }),
    command: Effect.fn("FactoryFeed.command")(function* (factoryId, command) {
      const { factory } = yield* factories.get(factoryId);
      const kept = new Set(Object.values(factory.modelRules));
      for (const selection of modelsOf(command)) {
        // Another rule may be changed while the model of this one is away.
        if (!selection || [...kept].some((rule) => Equal.equals(rule, selection))) continue;
        yield* checkModel(factory.projectId, selection);
      }
      yield* factories.command(factoryId, "user", command);
    }),
    launch: Effect.fn("FactoryFeed.launch")(function* (input, thread) {
      if (Option.isSome(yield* factories.forThread(input.orchestratorThreadId))) {
        return yield* thread;
      }
      const { factory } = yield* factories.create(input);
      return yield* thread.pipe(
        Effect.tapError(() => factories.remove(factory.id).pipe(Effect.ignoreCause({ log: true }))),
      );
    }),
  });
});

export const layer = Layer.effect(FactoryFeed, make);
