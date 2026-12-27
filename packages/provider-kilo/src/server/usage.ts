import { isKiloRegistryAgentConfig } from "@better-code/contracts";
import type { AcpRegistrySettings } from "@better-code/provider-acp-registry/settings";
import { expandHomePath } from "@better-code/provider-core/server/pathExpansion";
import {
  tokenCount,
  totalTokens,
  type ProviderUsageReader,
  type UsageRecord,
} from "@better-code/provider-core/server/usage";
import * as HostProcess from "@better-code/shared/HostProcess";
import * as NodeSqliteClient from "@better-code/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

type UsageRow = {
  readonly id: string;
  readonly sessionId: string;
  readonly timestampMs: number;
  readonly model: unknown;
  readonly providerId: unknown;
  readonly input: unknown;
  readonly output: unknown;
  readonly reasoning: unknown;
  readonly cacheRead: unknown;
  readonly cacheWrite: unknown;
  readonly cost: unknown;
};

function usageRecord(row: UsageRow): UsageRecord | null {
  if (typeof row.model !== "string" || !row.model.trim()) return null;
  const reasoningTokens = tokenCount(row.reasoning);
  const totals = {
    uncachedInputTokens: tokenCount(row.input),
    cachedInputTokens: tokenCount(row.cacheRead),
    cacheCreationTokens: tokenCount(row.cacheWrite),
    outputTokens: tokenCount(row.output) + reasoningTokens,
    reasoningTokens,
  };
  const reportedCostUsd =
    typeof row.cost === "number" &&
    Number.isFinite(row.cost) &&
    (row.cost > 0 || (row.cost === 0 && row.providerId === "kilo"))
      ? row.cost
      : null;
  if (totalTokens(totals) === 0 && !(reportedCostUsd !== null && reportedCostUsd > 0)) return null;
  return {
    provider: "kilo",
    model: row.model,
    timestampMs: row.timestampMs,
    sessionId: row.sessionId,
    dedupeKey: `kilo:${row.id}`,
    totals,
    reportedCostUsd,
    speed: "standard",
  };
}

/** Which requests to read: a stretch of history, or sessions with every subagent under them. */
type KiloUsageScope = { readonly sinceMs: number } | { readonly sessionIds: ReadonlyArray<string> };

export const readKiloUsage = Effect.fn("KiloUsage.read")(function* (scope: KiloUsageScope) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe("PRAGMA busy_timeout = 100");
  const tables = new Set(
    (yield* sql.unsafe<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )).map(({ name }) => name),
  );
  const records = new Map<string, UsageRecord>();
  const messageTables = (["session_message", "message"] as const).filter((table) =>
    tables.has(table),
  );
  /** Limits a table to the scope; `owner` is the session its rows are reported under. */
  const within = (alias: "message" | "part", table: string = alias) => {
    if ("sinceMs" in scope) {
      return {
        with: "",
        from: `${table} AS ${alias}`,
        owner: `${alias}.session_id`,
        where: `${alias}.time_created >= ?`,
        values: [scope.sinceMs],
      };
    }
    const asked = `SELECT value AS id, value AS root FROM json_each(?)`;
    return {
      with: `WITH RECURSIVE tree(id, root) AS (${asked}${
        tables.has("session")
          ? " UNION SELECT session.id, tree.root FROM session JOIN tree ON session.parent_id = tree.id"
          : ""
      })`,
      // CROSS JOIN keeps SQLite from scanning every step it ever recorded.
      from: `tree CROSS JOIN ${table} AS ${alias} ON ${alias}.session_id = tree.id`,
      owner: "tree.root",
      where: "1",
      values: [JSON.stringify(scope.sessionIds)],
    };
  };
  const add = (rows: ReadonlyArray<UsageRow>) => {
    for (const row of rows) {
      // A session asked for together with its parent is in both trees.
      if (records.has(row.id)) continue;
      const record = usageRecord(row);
      if (record !== null) records.set(row.id, record);
    }
  };
  const model = (data: string) =>
    `COALESCE(${data} ->> '$.model.id', ${data} ->> '$.model.modelID', ${data} ->> '$.modelID')`;
  const providerId =
    "COALESCE(message.data ->> '$.model.providerID', message.data ->> '$.providerID')";
  const tokens = (data: string) =>
    `${data} ->> '$.tokens.input' AS input, ${data} ->> '$.tokens.output' AS output,
     ${data} ->> '$.tokens.reasoning' AS reasoning, ${data} ->> '$.tokens.cache.read' AS cacheRead,
     ${data} ->> '$.tokens.cache.write' AS cacheWrite, ${data} ->> '$.cost' AS cost`;
  // Spelled as in Kilo's own partial index, which SQLite uses only for the same expression.
  const isStep = (part: string) =>
    `json_valid(${part}.data) AND json_extract(${part}.data, '$.type') = 'step-finish'`;

  const hasSteps = tables.has("message") && tables.has("part");
  if (hasSteps) {
    // A message keeps the tokens of its last step only, and Kilo adds a subagent's cost to it.
    const limit = within("part");
    add(
      yield* sql.unsafe<UsageRow>(
        `${limit.with}
         SELECT part.id, ${limit.owner} AS sessionId, part.time_created AS timestampMs,
                COALESCE(NULLIF(TRIM(part.data ->> '$.model.modelID'), ''),
                         ${model("message.data")}) AS model,
                ${providerId} AS providerId, ${tokens("part.data")}
           FROM ${limit.from} JOIN message ON message.id = part.message_id
          WHERE ${limit.where} AND ${isStep("part")} AND json_valid(message.data)
          ORDER BY part.time_created, part.id`,
        limit.values,
      ),
    );
  }
  for (const table of messageTables) {
    const role =
      table === "message"
        ? "message.data ->> '$.role' = 'assistant'"
        : "message.type IN ('assistant', 'compaction')";
    // Without a step, a cost with no tokens is what subagents of an interrupted reply spent.
    const unstepped =
      table === "message" && hasSteps
        ? `AND message.data ->> '$.tokens.output' > 0 AND NOT EXISTS (
             SELECT 1 FROM part WHERE part.message_id = message.id AND ${isStep("part")})`
        : "";
    const limit = within("message", table);
    add(
      yield* sql.unsafe<UsageRow>(
        `${limit.with}
         SELECT message.id, ${limit.owner} AS sessionId, message.time_created AS timestampMs,
                ${model("message.data")} AS model, ${providerId} AS providerId,
                ${tokens("message.data")}
           FROM ${limit.from}
          WHERE ${limit.where} AND CASE WHEN json_valid(message.data) THEN ${role} ${unstepped} END`,
        limit.values,
      ),
    );
  }

  const found = new Set<string>();
  let unfinished: ReadonlyArray<Pick<UsageRecord, "sessionId" | "timestampMs">> = [];
  if ("sessionIds" in scope) {
    for (const table of messageTables) {
      const limit = within("message", table);
      for (const row of yield* sql.unsafe<{ sessionId: string }>(
        `${limit.with} SELECT DISTINCT ${limit.owner} AS sessionId FROM ${limit.from}`,
        limit.values,
      )) {
        found.add(row.sessionId);
      }
    }
    if (hasSteps) {
      const limit = within("part");
      unfinished = yield* sql.unsafe<{ sessionId: string; timestampMs: number }>(
        `${limit.with}
         SELECT ${limit.owner} AS sessionId, MAX(part.time_created) AS timestampMs
           FROM ${limit.from}
          WHERE json_valid(part.data)
            AND json_extract(part.data, '$.type') IN ('step-start', 'step-finish')
          GROUP BY ${limit.owner}, part.message_id
         HAVING SUM(json_extract(part.data, '$.type') = 'step-start')
              > SUM(json_extract(part.data, '$.type') = 'step-finish')`,
        limit.values,
      );
    }
  }
  return { records: [...records.values()], readable: messageTables.length > 0, found, unfinished };
});

const databasesOf = Effect.fn("KiloUsage.databases")(function* (
  instances: ReadonlyArray<{ readonly environment: NodeJS.ProcessEnv }>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const databases = new Set<string>();
  for (const { environment } of instances) {
    const override = environment.KILO_DB?.trim() || "kilo.db";
    if (override === ":memory:") continue;
    const dataHome = expandHomePath(
      environment.XDG_DATA_HOME?.trim() || path.join(home, ".local", "share"),
      home,
    );
    const filename = path.resolve(dataHome, "kilo", expandHomePath(override, home));
    databases.add(yield* fs.realPath(filename).pipe(Effect.orElseSucceed(() => filename)));
  }
  return databases;
});

const readDatabase = (filename: string, scope: KiloUsageScope) =>
  readKiloUsage(scope).pipe(
    NodeSqliteClient.readOnly,
    Effect.provide(NodeSqliteClient.layer({ filename, readonly: true, readerWorker: true })),
  );

export const kiloUsageReader: ProviderUsageReader<
  AcpRegistrySettings,
  FileSystem.FileSystem | Path.Path
> = {
  kind: "scan",
  provider: "kilo",
  matchesInstance: ({ config }) => isKiloRegistryAgentConfig(config),
  scan: Effect.fn("KiloUsage.scan")(function* ({ instances, windowStartMs }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const databases = yield* databasesOf(instances);
    return yield* Effect.forEach(
      databases,
      (filename) =>
        Effect.gen(function* () {
          const dir = path.dirname(filename);
          const exists = yield* fs.exists(filename).pipe(Effect.orElseSucceed(() => false));
          if (!exists) return { dir, files: null };
          return yield* readDatabase(filename, { sinceMs: windowStartMs }).pipe(
            Effect.map(({ records, readable }) =>
              readable
                ? { dir, files: [{ path: filename, records }] }
                : {
                    dir,
                    files: [],
                    status: "partial" as const,
                    message: "Kilo history uses an unsupported format.",
                  },
            ),
            Effect.catchTags({
              SqlError: () =>
                Effect.succeed({
                  dir,
                  files: [],
                  status: "partial" as const,
                  message: "Kilo history could not be read.",
                }),
            }),
          );
        }),
      { concurrency: 2 },
    );
  }),
  sessions: Effect.fn("KiloUsage.sessions")(function* ({ instance, sessionIds }) {
    const fs = yield* FileSystem.FileSystem;
    const [filename] = yield* databasesOf([instance]);
    if (filename === undefined) return null;
    if (!(yield* fs.exists(filename).pipe(Effect.orElseSucceed(() => false)))) return null;
    return yield* readDatabase(filename, { sessionIds }).pipe(
      Effect.map((usage) => (usage.readable ? usage : null)),
      Effect.catchTags({ SqlError: () => Effect.succeed(null) }),
    );
  }),
};
