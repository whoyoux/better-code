import {
  Factory,
  FactoryAttempt,
  FactoryEvent,
  FactoryFinding,
  type FactoryId,
  type FactorySnapshot,
  FactoryStage,
  FactoryTask,
  FactoryThreadUsage,
  type ProjectId,
  type ThreadId,
} from "@better-code/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { NewFactoryEvent } from "./factoryTransitions.ts";

interface PayloadRow {
  readonly payload_json: string;
}

const codec = <A, I>(schema: Schema.Codec<A, I>) => {
  const json = Schema.fromJsonString(schema);
  const decode = Schema.decodeUnknownEffect(json);
  return {
    encode: Schema.encodeEffect(json),
    decodeAll: (rows: ReadonlyArray<PayloadRow>) =>
      Effect.forEach(rows, (row) => decode(row.payload_json)),
  };
};
const factories = codec(Factory);
const stages = codec(FactoryStage);
const tasks = codec(FactoryTask);
const attempts = codec(FactoryAttempt);
const findings = codec(FactoryFinding);
const events = codec(FactoryEvent);
const usage = codec(FactoryThreadUsage);

/** Rows as written by this store. A failure to read or write one is a defect. */
export class FactoryStore extends Context.Service<
  FactoryStore,
  {
    readonly get: (factoryId: FactoryId) => Effect.Effect<Option.Option<FactorySnapshot>>;
    /** Every factory that was not removed. */
    readonly all: Effect.Effect<ReadonlyArray<Factory>>;
    /** Newest first. */
    readonly list: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<Factory>>;
    /** The factory a thread orchestrates or, once that has ended, the last one it did. */
    readonly forThread: (threadId: ThreadId) => Effect.Effect<Option.Option<Factory>>;
    /** Factories that have not ended, for picking work up after a restart. */
    readonly open: Effect.Effect<ReadonlyArray<Factory>>;
    /** Open factories, and those that ended after `since`. */
    readonly openSince: (since: string) => Effect.Effect<ReadonlyArray<Factory>>;
    /** Leaves it out of every list. `get` still finds it. */
    readonly remove: (factoryId: FactoryId, at: string) => Effect.Effect<void>;
    readonly isRemoved: (factoryId: FactoryId) => Effect.Effect<boolean>;
    readonly events: (
      factoryId: FactoryId,
      since?: number,
    ) => Effect.Effect<ReadonlyArray<FactoryEvent>>;
    /** Writes what differs from `previous`, which must be what is stored. */
    readonly save: (
      previous: FactorySnapshot | null,
      next: FactorySnapshot,
      events: ReadonlyArray<NewFactoryEvent>,
    ) => Effect.Effect<void>;
    readonly usage: (factoryId: FactoryId) => Effect.Effect<ReadonlyArray<FactoryThreadUsage>>;
    /** Replaces what is stored for each of these threads. */
    readonly saveUsage: (
      factoryId: FactoryId,
      threads: ReadonlyArray<FactoryThreadUsage>,
    ) => Effect.Effect<void>;
    readonly transaction: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  }
>()("better-code/factory/FactoryStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const changed = <Row>(previous: ReadonlyArray<Row> | undefined, next: ReadonlyArray<Row>) => {
    const kept = new Set(previous);
    return next.filter((row) => !kept.has(row));
  };

  const get = Effect.fn("FactoryStore.get")(function* (factoryId: FactoryId) {
    const [factory] = yield* factories.decodeAll(
      yield* sql<PayloadRow>`SELECT payload_json FROM factories WHERE factory_id = ${factoryId}`,
    );
    if (factory === undefined) return Option.none<FactorySnapshot>();
    return Option.some<FactorySnapshot>({
      factory,
      stages: yield* stages.decodeAll(
        yield* sql<PayloadRow>`
          SELECT payload_json FROM factory_stages WHERE factory_id = ${factoryId} ORDER BY number
        `,
      ),
      tasks: yield* tasks.decodeAll(
        yield* sql<PayloadRow>`
          SELECT payload_json FROM factory_tasks WHERE factory_id = ${factoryId} ORDER BY number
        `,
      ),
      attempts: yield* attempts.decodeAll(
        yield* sql<PayloadRow>`
          SELECT payload_json FROM factory_attempts
          WHERE factory_id = ${factoryId} ORDER BY task_number, ordinal
        `,
      ),
      findings: yield* findings.decodeAll(
        yield* sql<PayloadRow>`
          SELECT payload_json FROM factory_findings WHERE factory_id = ${factoryId} ORDER BY number
        `,
      ),
    });
  }, Effect.orDie);

  const list = Effect.fn("FactoryStore.list")(function* (projectId: ProjectId) {
    return yield* factories.decodeAll(
      yield* sql<PayloadRow>`
        SELECT payload_json FROM factories
        WHERE project_id = ${projectId} AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC
      `,
    );
  }, Effect.orDie);

  const forThread = Effect.fn("FactoryStore.forThread")(function* (threadId: ThreadId) {
    const [factory] = yield* factories.decodeAll(
      yield* sql<PayloadRow>`
        SELECT payload_json FROM factories
        WHERE orchestrator_thread_id = ${threadId} AND deleted_at IS NULL
        ORDER BY ended_at IS NULL DESC, created_at DESC, rowid DESC LIMIT 1
      `,
    );
    return Option.fromUndefinedOr(factory);
  }, Effect.orDie);

  const open = sql<PayloadRow>`
    SELECT payload_json FROM factories WHERE ended_at IS NULL ORDER BY created_at
  `.pipe(Effect.flatMap(factories.decodeAll), Effect.orDie, Effect.withSpan("FactoryStore.open"));

  const all = sql<PayloadRow>`SELECT payload_json FROM factories WHERE deleted_at IS NULL`.pipe(
    Effect.flatMap(factories.decodeAll),
    Effect.orDie,
    Effect.withSpan("FactoryStore.all"),
  );

  const remove = Effect.fn("FactoryStore.remove")(function* (factoryId: FactoryId, at: string) {
    yield* sql`UPDATE factories SET deleted_at = ${at} WHERE factory_id = ${factoryId}`;
  }, Effect.orDie);

  const isRemoved = Effect.fn("FactoryStore.isRemoved")(function* (factoryId: FactoryId) {
    const rows = yield* sql`
      SELECT 1 FROM factories WHERE factory_id = ${factoryId} AND deleted_at IS NOT NULL
    `;
    return rows.length > 0;
  }, Effect.orDie);

  const openSince = Effect.fn("FactoryStore.openSince")(function* (since: string) {
    return yield* factories.decodeAll(
      yield* sql<PayloadRow>`
        SELECT payload_json FROM factories
        WHERE ended_at IS NULL OR ended_at > ${since} ORDER BY created_at
      `,
    );
  }, Effect.orDie);

  const readUsage = Effect.fn("FactoryStore.usage")(function* (factoryId: FactoryId) {
    return yield* usage.decodeAll(
      yield* sql<PayloadRow>`
        SELECT payload_json FROM factory_usage WHERE factory_id = ${factoryId} ORDER BY thread_id
      `,
    );
  }, Effect.orDie);

  const saveUsage = Effect.fn("FactoryStore.saveUsage")(
    function* (factoryId: FactoryId, threads: ReadonlyArray<FactoryThreadUsage>) {
      for (const thread of threads) {
        yield* sql`
          INSERT OR REPLACE INTO factory_usage (factory_id, thread_id, payload_json)
          VALUES (${factoryId}, ${thread.threadId}, ${yield* usage.encode(thread)})
        `;
      }
    },
    (effect) => sql.withTransaction(effect),
    Effect.orDie,
  );

  const readEvents = Effect.fn("FactoryStore.events")(function* (factoryId: FactoryId, since = 0) {
    return yield* events.decodeAll(
      yield* sql<PayloadRow>`
        SELECT payload_json FROM factory_events
        WHERE factory_id = ${factoryId} AND sequence > ${since} ORDER BY sequence
      `,
    );
  }, Effect.orDie);

  const save = Effect.fn("FactoryStore.save")(function* (
    previous: FactorySnapshot | null,
    next: FactorySnapshot,
    newEvents: ReadonlyArray<NewFactoryEvent>,
  ) {
    const { factory } = next;
    yield* sql`
      INSERT INTO factories
        (factory_id, project_id, orchestrator_thread_id, created_at, ended_at, payload_json)
      VALUES (${factory.id}, ${factory.projectId}, ${factory.orchestratorThreadId},
        ${factory.createdAt}, ${factory.endedAt}, ${yield* factories.encode(factory)})
      ON CONFLICT (factory_id) DO UPDATE SET
        ended_at = excluded.ended_at, payload_json = excluded.payload_json
    `;
    for (const stage of changed(previous?.stages, next.stages)) {
      yield* sql`
        INSERT OR REPLACE INTO factory_stages (factory_id, number, payload_json)
        VALUES (${factory.id}, ${stage.number}, ${yield* stages.encode(stage)})
      `;
    }
    for (const task of changed(previous?.tasks, next.tasks)) {
      yield* sql`
        INSERT OR REPLACE INTO factory_tasks (factory_id, number, payload_json)
        VALUES (${factory.id}, ${task.number}, ${yield* tasks.encode(task)})
      `;
    }
    for (const attempt of changed(previous?.attempts, next.attempts)) {
      yield* sql`
        INSERT OR REPLACE INTO factory_attempts (factory_id, task_number, ordinal, payload_json)
        VALUES (${factory.id}, ${attempt.taskNumber}, ${attempt.ordinal},
          ${yield* attempts.encode(attempt)})
      `;
    }
    for (const finding of changed(previous?.findings, next.findings)) {
      yield* sql`
        INSERT OR REPLACE INTO factory_findings (factory_id, number, payload_json)
        VALUES (${factory.id}, ${finding.number}, ${yield* findings.encode(finding)})
      `;
    }
    // Attempts and findings are history and are never deleted.
    const stageNumbers = new Set(next.stages.map((stage) => stage.number));
    for (const { number } of previous?.stages ?? []) {
      if (stageNumbers.has(number)) continue;
      yield* sql`DELETE FROM factory_stages WHERE factory_id = ${factory.id} AND number = ${number}`;
    }
    const taskNumbers = new Set(next.tasks.map((task) => task.number));
    for (const { number } of previous?.tasks ?? []) {
      if (taskNumbers.has(number)) continue;
      yield* sql`DELETE FROM factory_tasks WHERE factory_id = ${factory.id} AND number = ${number}`;
    }
    const [last] = yield* sql<{ readonly sequence: number }>`
      SELECT COALESCE(MAX(sequence), 0) AS sequence FROM factory_events
      WHERE factory_id = ${factory.id}
    `;
    for (const [index, event] of newEvents.entries()) {
      const sequence = Number(last?.sequence ?? 0) + index + 1;
      yield* sql`
        INSERT INTO factory_events (factory_id, sequence, payload_json)
        VALUES (${factory.id}, ${sequence}, ${yield* events.encode({ ...event, sequence })})
      `;
    }
  }, Effect.orDie);

  const transaction = Effect.fn("FactoryStore.transaction")(function* <A, E>(
    effect: Effect.Effect<A, E>,
  ) {
    return yield* sql.withTransaction(effect).pipe(Effect.catchTags({ SqlError: Effect.die }));
  });

  return FactoryStore.of({
    get,
    all,
    list,
    remove,
    isRemoved,
    forThread,
    open,
    openSince,
    events: readEvents,
    usage: readUsage,
    save,
    saveUsage,
    transaction,
  });
});

export const layer = Layer.effect(FactoryStore, make);
