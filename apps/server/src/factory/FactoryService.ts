import {
  type Factory,
  FactoryActionError,
  type FactoryActor,
  type FactoryCommand,
  type FactoryCreateInput,
  type FactoryEvent,
  FactoryId,
  FactoryNotFoundError,
  type FactorySnapshot,
  type ProjectId,
  type ServerSettingsError,
  type ThreadId,
} from "@better-code/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import type * as Result from "effect/Result";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ServerSettings from "../serverSettings.ts";
import * as FactoryStore from "./FactoryStore.ts";
import {
  commandFactory,
  type FactoryReport,
  reportFactory,
  type Transition,
  type TransitionContext,
} from "./factoryTransitions.ts";

/** The only place a factory changes. The UI and the orchestrator send the same commands. */
export class FactoryService extends Context.Service<
  FactoryService,
  {
    /** Ids of factories that changed, after the change is stored. */
    readonly changes: PubSub.PubSub<FactoryId>;
    /** Starts from the model rules and profile of the project's last factory. */
    readonly create: (
      input: FactoryCreateInput,
    ) => Effect.Effect<FactorySnapshot, FactoryActionError | ServerSettingsError>;
    readonly get: (factoryId: FactoryId) => Effect.Effect<FactorySnapshot, FactoryNotFoundError>;
    readonly list: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<Factory>>;
    readonly all: Effect.Effect<ReadonlyArray<Factory>>;
    readonly open: Effect.Effect<ReadonlyArray<Factory>>;
    /** Cancels the factory if it still runs, and leaves it out of every list. */
    readonly remove: (
      factoryId: FactoryId,
    ) => Effect.Effect<void, FactoryActionError | FactoryNotFoundError | ServerSettingsError>;
    readonly isRemoved: (factoryId: FactoryId) => Effect.Effect<boolean>;
    /** The factory a thread orchestrates or, once that has ended, the last one it did. */
    readonly forThread: (threadId: ThreadId) => Effect.Effect<Option.Option<Factory>>;
    /** Oldest first, after `since` when it is given. */
    readonly events: (
      factoryId: FactoryId,
      since?: number,
    ) => Effect.Effect<ReadonlyArray<FactoryEvent>>;
    /** Several commands are applied in order, all of them or none. */
    readonly command: (
      factoryId: FactoryId,
      actor: Exclude<FactoryActor, "system">,
      ...commands: readonly [FactoryCommand, ...ReadonlyArray<FactoryCommand>]
    ) => Effect.Effect<
      FactorySnapshot,
      FactoryActionError | FactoryNotFoundError | ServerSettingsError
    >;
    /** For the server's own runner: what happened to the work it started. */
    readonly report: (
      factoryId: FactoryId,
      report: FactoryReport,
    ) => Effect.Effect<
      FactorySnapshot,
      FactoryActionError | FactoryNotFoundError | ServerSettingsError
    >;
  }
>()("better-code/factory/FactoryService") {}

const make = Effect.gen(function* () {
  const store = yield* FactoryStore.FactoryStore;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<FactoryId>();
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const get = Effect.fn("FactoryService.get")(function* (factoryId: FactoryId) {
    const snapshot = yield* store.get(factoryId);
    if (Option.isNone(snapshot)) return yield* new FactoryNotFoundError({ factoryId });
    return snapshot.value;
  });

  const create = Effect.fn("FactoryService.create")(function* (input: FactoryCreateInput) {
    const { factoryEnabled, factoryMaxParallelTasks } = yield* settings.getSettings;
    if (!factoryEnabled) {
      return yield* new FactoryActionError({ reason: "factory_disabled", taskNumbers: [] });
    }
    const id = FactoryId.make(yield* random.uuidV4().pipe(Effect.orDie));
    const at = yield* now;
    const snapshot = yield* store.transaction(
      Effect.gen(function* () {
        const current = yield* store.forThread(input.orchestratorThreadId);
        if (Option.isSome(current) && current.value.endedAt === null) {
          return yield* new FactoryActionError({ reason: "thread_has_factory", taskNumbers: [] });
        }
        const [last] = yield* store.list(input.projectId);
        const created: FactorySnapshot = {
          factory: {
            ...input,
            id,
            status: "planning",
            problem: null,
            workspace: null,
            autonomy: "stop_after_stage",
            reviewMode: "per_task",
            modelProfile: last?.modelProfile ?? "balanced",
            modelRules: last?.modelRules ?? {},
            checkerPicks: {},
            costLimitUsd: null,
            costLimitReached: false,
            maxParallelTasks: factoryMaxParallelTasks,
            nextTaskNumber: 1,
            createdAt: at,
            updatedAt: at,
            endedAt: null,
            mergedAt: null,
          },
          stages: [],
          tasks: [],
          attempts: [],
          findings: [],
        };
        yield* store.save(null, created, [
          {
            occurredAt: at,
            actor: "user",
            kind: "factory_created",
            stageNumber: null,
            taskNumber: null,
            detail: null,
          },
        ]);
        return created;
      }),
    );
    yield* PubSub.publish(changes, id);
    return snapshot;
  });

  const change = Effect.fnUntraced(function* (
    factoryId: FactoryId,
    actor: FactoryActor,
    transition: (
      snapshot: FactorySnapshot,
      context: TransitionContext,
    ) => Result.Result<Transition, FactoryActionError>,
  ) {
    const { factoryMaxParallelTasks } = yield* settings.getSettings;
    const at = yield* now;
    const snapshot = yield* store.transaction(
      Effect.gen(function* () {
        const previous = yield* get(factoryId);
        const next = yield* Effect.fromResult(
          transition(previous, { actor, at, parallelLimit: factoryMaxParallelTasks }),
        );
        yield* store.save(previous, next.snapshot, next.events);
        return next.snapshot;
      }),
    );
    yield* PubSub.publish(changes, factoryId);
    return snapshot;
    // A commit whose change is never announced would leave the runner and the board behind.
  }, Effect.uninterruptible);

  const command: FactoryService["Service"]["command"] = Effect.fn("FactoryService.command")(
    function* (factoryId, actor, ...commands) {
      return yield* change(factoryId, actor, (snapshot, context) =>
        commandFactory(snapshot, commands, context),
      );
    },
  );

  return FactoryService.of({
    changes,
    create,
    get,
    all: store.all,
    remove: Effect.fn("FactoryService.remove")(function* (factoryId) {
      const { factory } = yield* get(factoryId);
      if (factory.endedAt === null) yield* command(factoryId, "user", { type: "factory.cancel" });
      yield* store.remove(factoryId, yield* now);
      yield* PubSub.publish(changes, factoryId);
    }),
    isRemoved: store.isRemoved,
    list: store.list,
    open: store.open,
    forThread: store.forThread,
    events: store.events,
    command,
    report: Effect.fn("FactoryService.report")(function* (factoryId, report) {
      return yield* change(factoryId, "system", (snapshot, context) =>
        reportFactory(snapshot, report, context),
      );
    }),
  });
});

export const layer = Layer.effect(FactoryService, make);
