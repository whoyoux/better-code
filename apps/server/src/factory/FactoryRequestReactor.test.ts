import {
  type Factory,
  FactoryId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2RuntimeRequest,
  RuntimeRequestId,
  ThreadId,
} from "@better-code/contracts";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as FactoryRequestReactor from "./FactoryRequestReactor.ts";
import * as FactoryService from "./FactoryService.ts";
import type { FactoryReport } from "./factoryTransitions.ts";

const factoryId = FactoryId.make("factory");
const agent = ThreadId.make("agent");
const subagent = ThreadId.make("subagent");
const stranger = ThreadId.make("stranger");

const run = Effect.fnUntraced(function* (
  pending: Readonly<Record<string, OrchestrationV2RuntimeRequest["kind"]>>,
  updated: ReadonlyArray<ThreadId>,
) {
  const reports: Array<FactoryReport> = [];
  const changes = yield* PubSub.unbounded<FactoryId>();
  const layer = FactoryRequestReactor.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({}),
        Layer.mock(FactoryService.FactoryService)({
          changes,
          report: (_, report) =>
            Effect.sync(() => reports.push(report)).pipe(Effect.as({} as never)),
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThread: (threadId) =>
            Effect.succeed({
              id: threadId,
              lineage: { rootThreadId: threadId === subagent ? agent : threadId },
              ...(threadId === agent ? { factory: { factoryId } } : {}),
            } as never),
          getThreadRecords: (threadId) =>
            Effect.succeed({
              runtimeRequests: Object.entries(pending)
                .filter(([id]) => id === threadId)
                .map(([id, kind]) => ({ id, kind, createdAt: DateTime.makeUnsafe(0) })),
            } as never),
        }),
      ),
    ),
  );
  yield* Effect.gen(function* () {
    const reactor = yield* FactoryRequestReactor.FactoryRequestReactor;
    for (const threadId of updated) {
      yield* reactor.handle({
        type: "runtime-request.updated",
        threadId,
        payload: { kind: pending[threadId] ?? "command" },
      } as OrchestrationV2DomainEvent);
    }
  }).pipe(Effect.provide(layer));
  return reports.map((report) => (report.type === "thread.request" ? report.request : null));
});
const waiting = (threadId: ThreadId, kind: "question" | "approval") => ({
  threadId,
  requestId: RuntimeRequestId.make(threadId),
  kind,
});

it.effect("shows what a factory agent waits for, and clears it once answered", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* run({ agent: "user_input" }, [agent]), [waiting(agent, "question")]);
    assert.deepEqual(yield* run({}, [agent]), [null]);
  }),
);

it.effect("passes a subagent's approval on, but leaves its question to the agent", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* run({ subagent: "command" }, [subagent]), [
      waiting(subagent, "approval"),
    ]);
    assert.deepEqual(yield* run({ subagent: "user_input" }, [subagent]), []);
  }),
);

it.effect("removes a factory whose thread is deleted", () =>
  Effect.gen(function* () {
    const removed: Array<FactoryId> = [];
    const layer = FactoryRequestReactor.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({}),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({}),
          Layer.mock(FactoryService.FactoryService)({
            changes: yield* PubSub.unbounded<FactoryId>(),
            forThread: (threadId) =>
              Effect.succeed(
                threadId === agent ? Option.some({ id: factoryId } as Factory) : Option.none(),
              ),
            remove: (id) => Effect.sync(() => void removed.push(id)),
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const reactor = yield* FactoryRequestReactor.FactoryRequestReactor;
      for (const threadId of [stranger, agent]) {
        yield* reactor.handle({ type: "thread.deleted", threadId } as OrchestrationV2DomainEvent);
      }
    }).pipe(Effect.provide(layer));
    assert.deepEqual(removed, [factoryId]);
  }),
);

it.effect("ignores threads outside a factory", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* run({ stranger: "command" }, [stranger]), []);
  }),
);
