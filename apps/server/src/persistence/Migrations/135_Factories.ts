import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE factories (
      factory_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      orchestrator_thread_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      ended_at TEXT,
      -- Set when its thread is deleted. Its agents are still stopped by what is stored.
      deleted_at TEXT,
      payload_json TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX factories_project ON factories (project_id, created_at)`;
  yield* sql`CREATE INDEX factories_thread ON factories (orchestrator_thread_id)`;
  // A thread orchestrates one factory at a time.
  yield* sql`
    CREATE UNIQUE INDEX factories_open_thread ON factories (orchestrator_thread_id)
    WHERE ended_at IS NULL
  `;
  yield* sql`
    CREATE TABLE factory_stages (
      factory_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (factory_id, number)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE factory_tasks (
      factory_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (factory_id, number)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE factory_attempts (
      factory_id TEXT NOT NULL,
      task_number INTEGER NOT NULL,
      ordinal INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (factory_id, task_number, ordinal)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE factory_findings (
      factory_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (factory_id, number)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE factory_events (
      factory_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (factory_id, sequence)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE factory_usage (
      factory_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (factory_id, thread_id)
    ) WITHOUT ROWID
  `;
});
