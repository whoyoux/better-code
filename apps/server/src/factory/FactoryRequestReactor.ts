import type {
  FactoryId,
  FactoryRequest,
  OrchestrationV2DomainEvent,
  OrchestrationV2RuntimeRequest,
  ThreadId,
} from "@better-code/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as FactoryService from "./FactoryService.ts";

/** Shows on the board what the factory's agents wait for, and ends a factory with its thread. */
export class FactoryRequestReactor extends Context.Service<
  FactoryRequestReactor,
  {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("better-code/factory/FactoryRequestReactor") {}

const kindOf = (request: OrchestrationV2RuntimeRequest): FactoryRequest["kind"] =>
  request.kind === "user_input" ? "question" : "approval";

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const factories = yield* FactoryService.FactoryService;

  const pendingIn = Effect.fnUntraced(function* (threadId: ThreadId) {
    const { runtimeRequests } = yield* projections.getThreadRecords(threadId, ["runtimeRequests"], {
      runtimeRequestStatuses: ["pending"],
    });
    const [oldest] = runtimeRequests.toSorted(
      (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
    );
    return oldest === undefined ? null : { threadId, requestId: oldest.id, kind: kindOf(oldest) };
  });

  /** `agentThreadId` is the thread the factory started; `askingThreadId` can be a subagent of it. */
  const update = Effect.fnUntraced(function* (
    factoryId: FactoryId,
    agentThreadId: ThreadId,
    askingThreadId: ThreadId,
  ) {
    const asked =
      (yield* pendingIn(askingThreadId)) ??
      (askingThreadId === agentThreadId ? null : yield* pendingIn(agentThreadId));
    yield* (
      factories
        .report(factoryId, { type: "thread.request", threadId: agentThreadId, request: asked })
        // The agent's turn ended meanwhile, and what it waited for with it.
        .pipe(Effect.catchTags({ FactoryActionError: () => Effect.void }))
    );
  });

  const quietly = Effect.catchCause((cause) =>
    Effect.logWarning("Could not show what a factory agent waits for", { cause }),
  );

  // Runs for every domain event; all but these two return before any work.
  const handle: FactoryRequestReactor["Service"]["handle"] = Effect.fnUntraced(function* (event) {
    if (event.type === "thread.deleted") {
      const factory = yield* factories.forThread(event.threadId);
      if (Option.isSome(factory)) yield* factories.remove(factory.value.id);
      return;
    }
    if (event.type !== "runtime-request.updated") return;
    const thread = yield* projections.getThread(event.threadId);
    if (thread.factory !== undefined) {
      return yield* update(thread.factory.factoryId, thread.id, thread.id);
    }
    const { rootThreadId } = thread.lineage;
    // A subagent's question goes to the agent that started it, but only a person can approve.
    if (rootThreadId === thread.id || kindOf(event.payload) === "question") return;
    const { factory } = yield* projections.getThread(rootThreadId);
    if (factory !== undefined) yield* update(factory.factoryId, rootThreadId, thread.id);
  }, quietly);

  /** A request answered or dropped while the server was down. */
  const catchUp = Effect.gen(function* () {
    for (const { id } of yield* factories.open) {
      const { attempts, stages } = yield* factories.get(id);
      const waiting = [
        ...attempts.map((attempt) => ({
          request: attempt.request,
          threads: [attempt.reviewerThreadId, attempt.testerThreadId, attempt.workerThreadId],
        })),
        ...stages.map((stage) => ({
          request: stage.request,
          threads: [stage.reviewerThreadId, stage.testerThreadId],
        })),
      ];
      for (const { request, threads } of waiting) {
        // Phases start in this order, so the last thread launched is the one at work.
        const agent = threads.find((threadId) => threadId !== null);
        if (request !== null && agent) yield* update(id, agent, request.threadId);
      }
    }
  }).pipe(quietly);

  return FactoryRequestReactor.of({
    handle,
    start: forkParked(
      // Side by side, so nothing that happens during the catch-up is missed.
      Effect.all([Stream.runForEach(engine.streamDomainEvents, handle), catchUp], {
        concurrency: "unbounded",
        discard: true,
      }).pipe(quietly),
    ),
  });
});

export const layer = Layer.effect(FactoryRequestReactor, make);
