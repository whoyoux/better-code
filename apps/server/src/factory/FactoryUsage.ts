import type {
  FactoryId,
  FactorySnapshot,
  FactoryThreadUsage,
  FactoryUsageGap,
  FactoryUsageRole,
  FactoryUsageRow,
  ModelSelection,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2RunStatus,
  ProviderInstanceId,
  ServerSettings as ServerSettingsValue,
  ThreadId,
  UsageTokenTotals,
} from "@better-code/contracts";
import { EMPTY_TOTALS, type UsageRecord } from "@better-code/provider-core/server/usage";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageService from "../usage/UsageService.ts";
import { factoryWakePrefix } from "./factoryJobs.ts";
import * as FactoryService from "./FactoryService.ts";
import * as FactoryStore from "./FactoryStore.ts";

/** Keeps what every thread of a factory used, as absolute amounts that replace the last ones. */
export class FactoryUsage extends Context.Service<
  FactoryUsage,
  {
    /** Ids of factories whose usage changed, after the change is stored. */
    readonly changes: PubSub.PubSub<FactoryId>;
    readonly get: (factoryId: FactoryId) => Effect.Effect<ReadonlyArray<FactoryThreadUsage>>;
    /** Reads again whatever may have changed since the last time. */
    readonly collect: (factoryId: FactoryId) => Effect.Effect<void>;
    /** The models among these whose use has no price, so no cost limit counts it. */
    readonly unpriced: (
      selections: ReadonlyArray<ModelSelection>,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly start: Effect.Effect<void, never, Scope.Scope>;
  }
>()("better-code/factory/FactoryUsage") {}

const REFRESH = Duration.seconds(15);
// Subagents in the background can go on after the turn that started them.
const SETTLE_MS = Duration.toMillis(Duration.minutes(10));
const ENDED_FOR = Duration.days(1);

const ACTIVE: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);
const GAPS: ReadonlyArray<FactoryUsageGap> = ["access_needed", "no_data", "interrupted"];
const SOURCES: ReadonlyArray<FactoryThreadUsage["source"]> = ["history", "session", "turns"];

interface FactoryAgent {
  readonly threadId: ThreadId;
  readonly role: FactoryUsageRole;
  readonly taskNumber: number | null;
  readonly stageNumber: number | null;
  /** The attempts this thread worked on, in order. */
  readonly attempts: ReadonlyArray<{ readonly ordinal: number; readonly startedAtMs: number }>;
  /** Null while it may still work. */
  readonly endedAtMs: number | null;
}

/** Everything the factory started, including tasks that were removed and checks that were redone. */
function agentsOf(
  { factory, stages, attempts }: FactorySnapshot,
  stored: ReadonlyArray<FactoryThreadUsage>,
): ReadonlyArray<FactoryAgent> {
  const agents = new Map<ThreadId, FactoryAgent>();
  const none = { taskNumber: null, stageNumber: null, attempts: [], endedAtMs: null };
  agents.set(factory.orchestratorThreadId, {
    ...none,
    threadId: factory.orchestratorThreadId,
    role: "orchestrator",
  });
  for (const attempt of attempts) {
    for (const role of ["worker", "tester", "reviewer"] as const) {
      const threadId = attempt[`${role}ThreadId`];
      if (threadId === null) continue;
      agents.set(threadId, {
        ...none,
        threadId,
        role,
        taskNumber: attempt.taskNumber,
        attempts: [
          ...(agents.get(threadId)?.attempts ?? []),
          { ordinal: attempt.ordinal, startedAtMs: Date.parse(attempt.startedAt) },
        ],
        endedAtMs: attempt.endedAt === null ? null : Date.parse(attempt.endedAt),
      });
    }
  }
  for (const { number, testerThreadId, reviewerThreadId } of stages) {
    if (testerThreadId !== null) {
      agents.set(testerThreadId, {
        ...none,
        threadId: testerThreadId,
        role: "tester",
        stageNumber: number,
      });
    }
    if (reviewerThreadId !== null) {
      agents.set(reviewerThreadId, {
        ...none,
        threadId: reviewerThreadId,
        role: "reviewer",
        stageNumber: number,
      });
    }
  }
  for (const { threadId, agentThreadId, role, taskNumber, stageNumber } of stored) {
    if (threadId !== agentThreadId || agents.has(threadId)) continue;
    agents.set(threadId, { ...none, threadId, role, taskNumber, stageNumber });
  }
  return [...agents.values()];
}

interface Span {
  readonly sinceMs: number;
  readonly untilMs: number;
}

const millis = (at: DateTime.Utc | null) => (at === null ? null : DateTime.toEpochMillis(at));

/** The orchestrator's thread can have a life before and after the factory, which is not its cost. */
function orchestratorSpan(
  { factory }: FactorySnapshot,
  runs: ReadonlyArray<OrchestrationV2Run>,
): Span {
  const sinceMs = Date.parse(factory.createdAt);
  if (factory.endedAt === null) return { sinceMs, untilMs: Infinity };
  const endedAtMs = Date.parse(factory.endedAt);
  let untilMs = endedAtMs;
  for (const run of runs) {
    // The final report is written after the end.
    const belongs =
      run.userMessageId.startsWith(factoryWakePrefix(factory.id)) ||
      (millis(run.startedAt) ?? Infinity) <= endedAtMs;
    if (!belongs) continue;
    untilMs = Math.max(
      untilMs,
      millis(run.completedAt) ?? (ACTIVE.has(run.status) ? Infinity : endedAtMs),
    );
  }
  return { sinceMs, untilMs };
}

interface ThreadWork {
  readonly threadId: ThreadId;
  readonly agent: FactoryAgent;
  readonly span: Span;
  readonly busy: boolean;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turns: ReadonlyArray<OrchestrationV2ProviderTurn>;
  readonly sessions: ReadonlyArray<{
    readonly provider: OrchestrationV2ProviderThread;
    readonly ids: ReadonlyArray<string>;
  }>;
}

const sameUsage = (a: FactoryThreadUsage, b: FactoryThreadUsage) =>
  Equal.equals({ ...a, readAt: "" }, { ...b, readAt: "" });

function addTokens(a: UsageTokenTotals, b: UsageTokenTotals): UsageTokenTotals {
  return {
    uncachedInputTokens: a.uncachedInputTokens + b.uncachedInputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    cacheCreationTokens: a.cacheCreationTokens + b.cacheCreationTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
  };
}

const make = Effect.gen(function* () {
  const store = yield* FactoryStore.FactoryStore;
  const factories = yield* FactoryService.FactoryService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const usage = yield* UsageService.UsageService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const changes = yield* PubSub.unbounded<FactoryId>();
  const lock = yield* Semaphore.make(1);
  /** What prices and access were when each factory was last read. */
  const readWith = new Map<FactoryId, string>();

  const pricingOf = ({
    providerInstances,
    usageModelAliases,
    usagePriceOverrides,
  }: ServerSettingsValue) =>
    JSON.stringify([
      Object.entries(providerInstances).map(([id, { usageAccess }]) => [id, usageAccess ?? null]),
      usageModelAliases,
      usagePriceOverrides,
    ]);

  const recordsOf = (threadId: ThreadId) =>
    projections.getThreadRecords(threadId, ["runs", "providerThreads", "providerTurns"]).pipe(
      Effect.map((records) => records),
      // A deleted thread keeps the usage that is stored for it.
      Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(null) }),
    );

  /** The agent's own thread and those it delegated to, except what cannot have changed. */
  const workOf = Effect.fnUntraced(function* (
    snapshot: FactorySnapshot,
    agent: FactoryAgent,
    stored: ReadonlyMap<ThreadId, FactoryThreadUsage>,
    seen: Set<ThreadId>,
    everything: boolean,
  ) {
    const work: Array<ThreadWork> = [];
    const readAtMs = (threadId: ThreadId) => {
      const last = stored.get(threadId);
      return last === undefined ? -Infinity : Date.parse(last.readAt);
    };
    if (
      !everything &&
      agent.endedAtMs !== null &&
      readAtMs(agent.threadId) > agent.endedAtMs + SETTLE_MS
    ) {
      return work;
    }
    let span: Span = { sinceMs: -Infinity, untilMs: Infinity };
    const queue = [agent.threadId];
    for (let threadId = queue.shift(); threadId !== undefined; threadId = queue.shift()) {
      if (seen.has(threadId)) continue;
      seen.add(threadId);
      const records = yield* recordsOf(threadId);
      if (records === null) continue;
      if (agent.role === "orchestrator" && threadId === agent.threadId) {
        span = orchestratorSpan(snapshot, records.runs);
      }
      const { sinceMs, untilMs } = span;
      const runs = records.runs.filter(
        (run) =>
          (millis(run.startedAt) ?? millis(run.requestedAt) ?? 0) < untilMs &&
          (millis(run.completedAt) ?? Infinity) >= sinceMs,
      );
      queue.push(...(yield* projections.listAppOwnedChildThreadIds(threadId)));
      const busy = runs.some(({ status }) => ACTIVE.has(status));
      const lastEndMs = Math.max(-Infinity, ...runs.map((run) => millis(run.completedAt) ?? 0));
      if (runs.length === 0) continue;
      if (!everything && !busy && readAtMs(threadId) > lastEndMs + SETTLE_MS) continue;
      const turns = records.providerTurns;
      work.push({
        threadId,
        agent,
        span,
        busy,
        runs,
        turns,
        sessions: records.providerThreads
          .filter((provider) => provider.appThreadId === threadId)
          .map((provider) => {
            const refs = [
              provider.nativeThreadRef,
              ...turns
                .filter((turn) => turn.providerThreadId === provider.id)
                .map((turn) => turn.nativeThreadRef ?? null),
            ];
            return { provider, ids: [...new Set(refs.flatMap((ref) => ref?.nativeId ?? []))] };
          }),
      });
    }
    return work;
  });

  const measure = Effect.fnUntraced(function* (
    { agent, busy, runs, sessions, span, threadId, turns }: ThreadWork,
    histories: ReadonlyMap<ProviderInstanceId, UsageService.SessionUsage>,
    counted: Set<string>,
    readAt: string,
  ) {
    const rows = new Map<string, FactoryUsageRow>();
    const gaps = new Set<FactoryUsageGap>();
    const sources = new Set<FactoryThreadUsage["source"]>();
    const inSpan = (atMs: number) => atMs >= span.sinceMs && atMs <= span.untilMs;
    const attemptAt = (atMs: number) =>
      (agent.attempts.findLast(({ startedAtMs }) => startedAtMs <= atMs) ?? agent.attempts[0])
        ?.ordinal ?? null;
    const add = (row: FactoryUsageRow) => {
      const key = JSON.stringify([
        row.sessionId,
        row.attempt,
        row.model,
        row.costSource,
        row.currency,
      ]);
      const held = rows.get(key);
      rows.set(
        key,
        held === undefined
          ? row
          : {
              ...held,
              amount: held.amount + row.amount,
              tokens:
                held.tokens === null || row.tokens === null
                  ? null
                  : addTokens(held.tokens, row.tokens),
            },
      );
    };
    const addPriced = (sessionId: string, record: UsageService.PricedUsageRecord) =>
      add({
        sessionId,
        attempt: attemptAt(record.timestampMs),
        model: record.model,
        tokens: record.totals,
        amount: record.costUsd,
        currency: "USD",
        costSource: record.costSource,
      });

    for (const { provider, ids } of sessions) {
      const ownRuns = runs.filter((run) => run.providerThreadId === provider.id);
      const ownTurns = turns.filter((turn) => turn.providerThreadId === provider.id);
      const [sessionId] = ids;
      if (sessionId === undefined) continue;
      const history = histories.get(provider.providerInstanceId);
      if (history?.status === "read" && ids.some((id) => history.found.has(id))) {
        sources.add("history");
        for (const record of history.records) {
          if (!ids.includes(record.sessionId) || !inSpan(record.timestampMs)) continue;
          if (record.dedupeKey !== null) {
            if (counted.has(record.dedupeKey)) continue;
            counted.add(record.dedupeKey);
          }
          addPriced(record.sessionId, record);
        }
        if (
          !busy &&
          history.unfinished.some((cut) => ids.includes(cut.sessionId) && inSpan(cut.timestampMs))
        ) {
          gaps.add("interrupted");
        }
        continue;
      }
      if (ownRuns.length === 0) continue;
      if (history?.status === "access_needed") gaps.add("access_needed");

      const cost = provider.contextUsage?.cost;
      const model = ownRuns.at(-1)!.modelSelection.model;
      if (cost !== undefined && cost.amount >= 0) {
        sources.add("session");
        // The total cannot be split, so an older or copied conversation would come with it.
        if (DateTime.toEpochMillis(provider.createdAt) < span.sinceMs || provider.forkedFrom) {
          gaps.add("no_data");
          continue;
        }
        add({
          sessionId,
          attempt: agent.attempts.at(-1)?.ordinal ?? null,
          model,
          tokens: null,
          amount: cost.amount,
          currency: cost.currency,
          costSource: "providerReported",
        });
        continue;
      }

      sources.add("turns");
      const kind = UsageService.usageProviderOf(provider.driver);
      const records: Array<UsageRecord> = [];
      for (const turn of ownTurns) {
        const endedAtMs = millis(turn.completedAt);
        if (endedAtMs === null || !inSpan(endedAtMs)) continue;
        const tokens = turn.turnTokenUsage;
        if (kind === undefined || tokens?.inputTokens === undefined) {
          gaps.add(turn.status === "interrupted" ? "interrupted" : "no_data");
          continue;
        }
        const cached = tokens.cachedInputTokens ?? 0;
        const written = tokens.cacheCreationTokens ?? 0;
        // Only the main agent is counted here, and not always all of it.
        const { inputTokens: otherInput = 0, outputTokens: otherOutput = 0 } =
          tokens.otherUsage ?? {};
        if (
          tokens.usageStatus !== "complete" ||
          tokens.hasSubagents ||
          otherInput + otherOutput > 0
        ) {
          gaps.add("no_data");
        }
        records.push({
          provider: kind,
          timestampMs: endedAtMs,
          model: turn.model ?? tokens.models?.[0] ?? model,
          sessionId,
          totals: {
            ...EMPTY_TOTALS,
            uncachedInputTokens: Math.max(0, tokens.inputTokens - cached - written),
            cachedInputTokens: cached,
            cacheCreationTokens: written,
            outputTokens: tokens.outputTokens ?? 0,
            reasoningTokens: tokens.reasoningTokens ?? 0,
          },
          ...(tokens.cacheCreation1hTokens === undefined
            ? {}
            : { cacheCreation1hTokens: tokens.cacheCreation1hTokens }),
          reportedCostUsd: null,
          speed: "standard",
          dedupeKey: null,
        });
      }
      for (const record of yield* usage.price(records)) addPriced(sessionId, record);
    }
    return {
      threadId,
      agentThreadId: agent.threadId,
      role: agent.role,
      taskNumber: agent.taskNumber,
      stageNumber: agent.stageNumber,
      source: SOURCES.findLast((source) => sources.has(source)) ?? "history",
      rows: [...rows.values()],
      gap: GAPS.find((gap) => gaps.has(gap)) ?? null,
      readAt,
    } satisfies FactoryThreadUsage;
  });

  const read = Effect.fnUntraced(function* (factoryId: FactoryId) {
    const readAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
    const snapshot = yield* factories.get(factoryId);
    const rows = yield* store.usage(factoryId);
    const stored = new Map(rows.map((row) => [row.threadId, row] as const));
    const pricing = pricingOf(yield* settings.getSettings);
    // An ended factory keeps the prices it was counted with.
    const everything = snapshot.factory.endedAt === null && readWith.get(factoryId) !== pricing;

    const seen = new Set<ThreadId>();
    const work: Array<ThreadWork> = [];
    for (const agent of agentsOf(snapshot, rows)) {
      work.push(...(yield* workOf(snapshot, agent, stored, seen, everything)));
    }

    const sessionIds = new Map<ProviderInstanceId, Set<string>>();
    for (const { provider, ids } of work.flatMap(({ sessions }) => sessions)) {
      const known = sessionIds.get(provider.providerInstanceId) ?? new Set();
      sessionIds.set(provider.providerInstanceId, known);
      for (const id of ids) known.add(id);
    }
    const histories = new Map<ProviderInstanceId, UsageService.SessionUsage>();
    for (const [instanceId, ids] of sessionIds) {
      if (ids.size === 0) continue;
      histories.set(instanceId, yield* usage.readSessions({ instanceId, sessionIds: [...ids] }));
    }

    const counted = new Set<string>();
    const fresh: Array<FactoryThreadUsage> = [];
    let changed = false;
    for (const thread of work) {
      const measured = yield* measure(thread, histories, counted, readAt);
      const last = stored.get(thread.threadId);
      // A history that went away must not take what it already said with it.
      const next =
        last !== undefined &&
        last.rows.length > 0 &&
        SOURCES.indexOf(last.source) < SOURCES.indexOf(measured.source)
          ? { ...last, gap: measured.gap ?? last.gap ?? "no_data" }
          : measured;
      fresh.push(next);
      changed ||= last === undefined || !sameUsage(last, next);
    }
    yield* store.saveUsage(factoryId, fresh);
    readWith.set(factoryId, pricing);
    if (changed) yield* PubSub.publish(changes, factoryId);
  });

  const collect = Effect.fn("FactoryUsage.collect")(function* (factoryId: FactoryId) {
    yield* lock
      .withPermit(read(factoryId))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not read what a factory used", { factoryId, cause }),
        ),
      );
  });

  const collectAll = Effect.gen(function* () {
    const since = DateTime.subtractDuration(yield* DateTime.now, ENDED_FOR);
    const recent = yield* store.openSince(DateTime.formatIso(since));
    yield* Effect.forEach(recent, ({ id }) => collect(id), { discard: true });
  });

  return FactoryUsage.of({
    changes,
    get: store.usage,
    collect,
    unpriced: Effect.fn("FactoryUsage.unpriced")(
      function* (selections) {
        const { providerInstances } = yield* settings.getSettings;
        const records = selections.flatMap(({ instanceId, model }): ReadonlyArray<UsageRecord> => {
          const driver = providerInstances[instanceId]?.driver ?? instanceId;
          const provider = UsageService.usageProviderOf(driver);
          // Agents without a price list, Kilo among them, report what they cost themselves.
          if (provider === undefined) return [];
          return [
            {
              provider,
              timestampMs: 0,
              model,
              sessionId: "",
              totals: { ...EMPTY_TOTALS, uncachedInputTokens: 1, outputTokens: 1 },
              reportedCostUsd: null,
              speed: "standard",
              dedupeKey: null,
            },
          ];
        });
        const priced = yield* usage.price(records);
        return [
          ...new Set(
            priced.flatMap(({ costSource }, index) =>
              costSource === "unpriced" ? [records[index]!.model] : [],
            ),
          ),
        ];
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not look up the prices of a factory's models", { cause }).pipe(
          Effect.as([]),
        ),
      ),
    ),
    start: Effect.gen(function* () {
      const factoryChanges = yield* PubSub.subscribe(factories.changes);
      yield* forkParked(
        Stream.merge(
          Stream.fromSubscription(factoryChanges).pipe(Stream.map(collect)),
          Stream.tick(REFRESH).pipe(Stream.map(() => collectAll)),
        ).pipe(Stream.runForEach((collecting) => collecting)),
      );
    }).pipe(Effect.withSpan("FactoryUsage.start")),
  });
});

export const layer = Layer.effect(FactoryUsage, make);
