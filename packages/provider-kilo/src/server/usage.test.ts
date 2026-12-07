import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { readKiloUsage } from "./usage.ts";

it.effect("uses Kilo step charges, keeps free requests and filters history by date", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.unsafe(
      "CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)",
    );
    yield* sql.unsafe(
      "CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, time_created INTEGER, data TEXT)",
    );
    yield* sql.unsafe("CREATE TABLE part (message_id TEXT, data TEXT)");
    const tokens = { input: 20, output: 4, reasoning: 2, cache: { read: 10, write: 0 } };
    const paid = JSON.stringify({
      role: "assistant",
      providerID: "kilo",
      modelID: "deepseek/model",
      cost: 0.75,
      tokens,
    });
    const free = JSON.stringify({
      model: { id: "kilo-auto/free", providerID: "kilo" },
      cost: 0,
      tokens,
    });
    yield* sql.unsafe(
      "INSERT INTO message VALUES ('paid', 'session', 200, ?), ('old', 'session', 50, ?)",
      [paid, paid],
    );
    yield* sql.unsafe("INSERT INTO part VALUES ('paid', ?)", [
      JSON.stringify({ type: "step-finish", cost: 0.25 }),
    ]);
    yield* sql.unsafe(
      "INSERT INTO session_message VALUES ('free', 'session', 'assistant', 300, ?)",
      [free],
    );

    const result = yield* readKiloUsage(100);
    assert.deepEqual(
      result.records.map(({ provider, model, reportedCostUsd, totals }) => ({
        provider,
        model,
        reportedCostUsd,
        totals,
      })),
      [
        {
          provider: "kilo",
          model: "kilo-auto/free",
          reportedCostUsd: 0,
          totals: {
            uncachedInputTokens: 20,
            cachedInputTokens: 10,
            cacheCreationTokens: 0,
            outputTokens: 6,
            reasoningTokens: 2,
          },
        },
        {
          provider: "kilo",
          model: "deepseek/model",
          reportedCostUsd: 0.25,
          totals: {
            uncachedInputTokens: 20,
            cachedInputTokens: 10,
            cacheCreationTokens: 0,
            outputTokens: 6,
            reasoningTokens: 2,
          },
        },
      ],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
