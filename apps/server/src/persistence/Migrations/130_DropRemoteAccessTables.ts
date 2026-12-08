import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Better Code is local only: webhooks, peer links, device connections and DPoP proof keys are gone.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const table of [
    "scheduled_task_webhook_deliveries",
    "scheduled_task_webhook_relay_deliveries",
    "scheduled_task_webhook_replay_keys",
    "scheduled_task_webhook_pending",
    "peer_environment_links",
    "auth_connect_devices",
    "workflow_hooks",
  ]) {
    yield* sql`DROP TABLE IF EXISTS ${sql(table)}`;
  }
  for (const table of ["auth_pairing_links", "auth_sessions"]) {
    const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(${sql(table)})`;
    if (columns.some((column) => column.name === "proof_key_thumbprint")) {
      yield* sql`ALTER TABLE ${sql(table)} DROP COLUMN proof_key_thumbprint`;
    }
  }
});
