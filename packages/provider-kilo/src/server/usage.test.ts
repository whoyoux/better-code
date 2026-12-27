import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { readKiloUsage } from "./usage.ts";

const tokens = (input: number, output: number, reasoning = 0, read = 0) => ({
  input,
  output,
  reasoning,
  cache: { read, write: 0 },
});
type Tokens = ReturnType<typeof tokens>;

const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of [
    "CREATE TABLE session (id TEXT, parent_id TEXT)",
    "CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)",
    "CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, time_created INTEGER, data TEXT)",
    "CREATE TABLE part (id TEXT, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)",
  ]) {
    yield* sql.unsafe(statement);
  }
  const at = new Map<string, readonly [session: string, time: number]>();
  let parts = 0;
  const part = (message: string, data: object) => {
    const [session, time] = at.get(message)!;
    parts += 1;
    return sql.unsafe("INSERT INTO part VALUES (?, ?, ?, ?, ?)", [
      `part-${parts}`,
      message,
      session,
      time + parts,
      JSON.stringify(data),
    ]);
  };
  return {
    sql,
    session: (id: string, parent: string | null = null) =>
      sql.unsafe("INSERT INTO session VALUES (?, ?)", [id, parent]),
    reply: (
      id: string,
      session: string,
      time: number,
      data: { readonly model?: string; readonly cost: number; readonly tokens: Tokens },
    ) => {
      at.set(id, [session, time]);
      const { model = "deepseek/model", ...rest } = data;
      return sql.unsafe("INSERT INTO message VALUES (?, ?, ?, ?)", [
        id,
        session,
        time,
        JSON.stringify({ role: "assistant", providerID: "kilo", modelID: model, ...rest }),
      ]);
    },
    begin: (message: string) => part(message, { type: "step-start" }),
    step: (message: string, cost: number, used: Tokens, routed?: string) =>
      Effect.andThen(
        part(message, { type: "step-start" }),
        part(message, {
          type: "step-finish",
          cost,
          tokens: used,
          ...(routed === undefined ? {} : { model: { providerID: "kilo", modelID: routed } }),
        }),
      ),
  };
});

const brief = (result: Effect.Success<ReturnType<typeof readKiloUsage>>) =>
  result.records.map(({ sessionId, model, reportedCostUsd, totals }) => [
    sessionId,
    model,
    reportedCostUsd,
    totals.uncachedInputTokens,
    totals.outputTokens,
  ]);
const layerDatabase = NodeSqliteClient.layer({ filename: ":memory:" });

it.effect("counts every step, keeps free requests and filters history by date", () =>
  Effect.gen(function* () {
    const db = yield* setup;
    // The message holds the last step's tokens, and a subagent's cost on top of its own.
    yield* db.reply("paid", "session", 200, { cost: 0.75, tokens: tokens(20, 4, 2, 10) });
    yield* db.step("paid", 0.1, tokens(5, 1));
    yield* db.step("paid", 0.15, tokens(20, 4, 2, 10));
    yield* db.reply("old", "session", 50, { cost: 0.75, tokens: tokens(20, 4) });
    yield* db.reply("stepless", "session", 210, { cost: 0.5, tokens: tokens(7, 3) });
    yield* db.sql.unsafe(
      "INSERT INTO session_message VALUES ('free', 'session', 'assistant', 300, ?)",
      [
        JSON.stringify({
          model: { id: "kilo-auto/free", providerID: "kilo" },
          cost: 0,
          tokens: tokens(20, 4, 2),
        }),
      ],
    );

    assert.deepEqual(brief(yield* readKiloUsage({ sinceMs: 100 })), [
      ["session", "deepseek/model", 0.1, 5, 1],
      ["session", "deepseek/model", 0.15, 20, 6],
      ["session", "kilo-auto/free", 0, 20, 6],
      ["session", "deepseek/model", 0.5, 7, 3],
    ]);
  }).pipe(Effect.provide(layerDatabase)),
);

it.effect("reads a session with its subagents once, under the models that really answered", () =>
  Effect.gen(function* () {
    const db = yield* setup;
    yield* db.session("root");
    yield* db.session("child", "root");
    yield* db.session("grandchild", "child");
    yield* db.session("other");
    // Kilo carried 0.7 of its subagents over into the parent's message.
    yield* db.reply("a", "root", 100, { model: "kilo-auto/best", cost: 1, tokens: tokens(9, 9) });
    yield* db.step("a", 0.3, tokens(9, 9), "vendor/strong");
    yield* db.reply("b", "child", 110, { cost: 0.7, tokens: tokens(8, 8) });
    yield* db.step("b", 0.5, tokens(8, 8));
    yield* db.reply("c", "grandchild", 120, { cost: 0.2, tokens: tokens(7, 7) });
    yield* db.step("c", 0.2, tokens(7, 7));
    yield* db.reply("d", "other", 130, { cost: 5, tokens: tokens(6, 6) });
    yield* db.step("d", 5, tokens(6, 6));

    const expected = [
      ["root", "vendor/strong", 0.3, 9, 9],
      ["root", "deepseek/model", 0.5, 8, 8],
      ["root", "deepseek/model", 0.2, 7, 7],
    ];
    const read = yield* readKiloUsage({ sessionIds: ["root", "missing"] });
    assert.deepEqual(brief(read), expected);
    assert.deepEqual([...read.found], ["root"]);
    assert.deepEqual(read.unfinished, []);
    // Asking for a subagent beside its parent adds nothing.
    const both = yield* readKiloUsage({ sessionIds: ["root", "child"] });
    assert.equal(both.records.length, 3);
  }).pipe(Effect.provide(layerDatabase)),
);

it.effect("reports a cut-off reply as unfinished and never as its subagents' cost", () =>
  Effect.gen(function* () {
    const db = yield* setup;
    yield* db.session("root");
    yield* db.session("child", "root");
    yield* db.reply("a", "root", 100, { cost: 0.5, tokens: tokens(0, 0) });
    yield* db.begin("a");
    yield* db.reply("b", "child", 110, { cost: 0.5, tokens: tokens(8, 8) });
    yield* db.step("b", 0.5, tokens(8, 8));

    const read = yield* readKiloUsage({ sessionIds: ["root"] });
    assert.deepEqual(brief(read), [["root", "deepseek/model", 0.5, 8, 8]]);
    assert.deepEqual(
      read.unfinished.map(({ sessionId }) => sessionId),
      ["root"],
    );
  }).pipe(Effect.provide(layerDatabase)),
);
