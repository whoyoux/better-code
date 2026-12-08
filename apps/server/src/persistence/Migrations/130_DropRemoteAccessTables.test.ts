import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("130_DropRemoteAccessTables", (it) => {
  it.effect("drops remote access tables and proof key columns, keeping sessions", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 129 });
      yield* sql`
        INSERT INTO auth_sessions (
          session_id, subject, scopes, method, client_device_type, issued_at, expires_at,
          proof_key_thumbprint
        ) VALUES (
          'session-1', 'desktop-bootstrap', '[]', 'bearer-access-token', 'desktop',
          '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'thumbprint'
        )
      `;

      yield* runMigrations({ toMigrationInclusive: 130 });

      const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master
        WHERE type = 'table'
          AND (name LIKE 'scheduled_task_webhook%' OR name IN (
            'peer_environment_links', 'auth_connect_devices', 'workflow_hooks'
          ))
      `;
      assert.deepStrictEqual(tables, []);
      for (const table of ["auth_pairing_links", "auth_sessions"]) {
        const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(${sql(table)})`;
        assert.notInclude(
          columns.map((column) => column.name),
          "proof_key_thumbprint",
        );
      }
      const sessions = yield* sql<{ readonly session_id: string }>`
        SELECT session_id FROM auth_sessions
      `;
      assert.deepStrictEqual(sessions, [{ session_id: "session-1" }]);
    }),
  );
});
