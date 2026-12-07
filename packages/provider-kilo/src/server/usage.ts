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

export const readKiloUsage = Effect.fn("KiloUsage.read")(function* (sinceMs: number) {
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
  for (const table of messageTables) {
    const role =
      table === "message"
        ? "message.data ->> '$.role' = 'assistant'"
        : "message.type IN ('assistant', 'compaction')";
    // Kilo can add a subagent's cost to a parent's message. Step costs exclude that carried total.
    const stepCost =
      table === "message" && tables.has("part")
        ? `(SELECT SUM(CASE WHEN json_valid(part.data) AND part.data ->> '$.type' = 'step-finish'
                  THEN part.data ->> '$.cost' END)
            FROM part WHERE part.message_id = message.id)`
        : "NULL";
    const rows = yield* sql.unsafe<UsageRow>(
      `SELECT message.id, message.session_id AS sessionId, message.time_created AS timestampMs,
              COALESCE(message.data ->> '$.model.id', message.data ->> '$.model.modelID',
                       message.data ->> '$.modelID') AS model,
              COALESCE(message.data ->> '$.model.providerID', message.data ->> '$.providerID') AS providerId,
              message.data ->> '$.tokens.input' AS input, message.data ->> '$.tokens.output' AS output,
              message.data ->> '$.tokens.reasoning' AS reasoning,
              message.data ->> '$.tokens.cache.read' AS cacheRead,
              message.data ->> '$.tokens.cache.write' AS cacheWrite,
              COALESCE(${stepCost}, message.data ->> '$.cost') AS cost
         FROM ${table} AS message
        WHERE message.time_created >= ? AND CASE WHEN json_valid(message.data) THEN ${role} END`,
      [sinceMs],
    );
    for (const row of rows) {
      if (records.has(row.id)) continue;
      const record = usageRecord(row);
      if (record !== null) records.set(row.id, record);
    }
  }
  return { records: [...records.values()], readable: messageTables.length > 0 };
});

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
    return yield* Effect.forEach(
      databases,
      (filename) =>
        Effect.gen(function* () {
          const dir = path.dirname(filename);
          const exists = yield* fs.exists(filename).pipe(Effect.orElseSucceed(() => false));
          if (!exists) return { dir, files: null };
          return yield* readKiloUsage(windowStartMs).pipe(
            NodeSqliteClient.readOnly,
            Effect.provide(
              NodeSqliteClient.layer({ filename, readonly: true, readerWorker: true }),
            ),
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
};
