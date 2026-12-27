import {
  factoryCost,
  type FactoryAttempt,
  type FactoryColumn,
  type FactoryCost,
  type FactorySnapshot,
  type FactoryStage,
  type FactoryTask,
  type FactoryThreadUsage,
  type FactoryUsageGap,
  type FactoryUsageRole,
} from "@better-code/contracts";

const COLUMNS: ReadonlyArray<FactoryColumn> = ["todo", "in_progress", "test", "review", "done"];

/** Review has a column only when each task is reviewed, or a task is still in it. */
export function factoryColumns({
  factory,
  tasks,
}: Pick<FactorySnapshot, "factory" | "tasks">): ReadonlyArray<FactoryColumn> {
  return factory.reviewMode === "per_task" || tasks.some(({ column }) => column === "review")
    ? COLUMNS
    : COLUMNS.filter((column) => column !== "review");
}

export function stageTasks(
  tasks: ReadonlyArray<FactoryTask>,
  stageNumber: number,
): ReadonlyArray<FactoryTask> {
  return tasks
    .filter((task) => task.stageNumber === stageNumber && !task.cancelled)
    .toSorted((a, b) => a.position - b.position || a.number - b.number);
}

/** The stage the factory works on: the first that is not done, or the last one. */
export function currentStageNumber(stages: ReadonlyArray<FactoryStage>): number | null {
  return (stages.find(({ status }) => status !== "done") ?? stages.at(-1))?.number ?? null;
}

export function taskAttempts(
  attempts: ReadonlyArray<FactoryAttempt>,
  taskNumber: number,
): ReadonlyArray<FactoryAttempt> {
  return attempts
    .filter((attempt) => attempt.taskNumber === taskNumber)
    .toSorted((a, b) => b.ordinal - a.ordinal);
}

/** Unfinished tasks this one waits for. */
export function blockingTasks(
  tasks: ReadonlyArray<FactoryTask>,
  task: Pick<FactoryTask, "dependsOn">,
): ReadonlyArray<number> {
  return task.dependsOn.filter(
    (number) => tasks.find((candidate) => candidate.number === number)?.column !== "done",
  );
}

/** The thread that has the task now, or had it last. */
export function attemptThreadId(attempt: FactoryAttempt) {
  if (attempt.request !== null) return attempt.request.threadId;
  if (attempt.phase === "testing") return attempt.testerThreadId;
  if (attempt.phase === "reviewing") return attempt.reviewerThreadId;
  return attempt.workerThreadId;
}

export interface FactoryCostLine {
  readonly key: string;
  readonly role: FactoryUsageRole;
  /** Null for usage whose model nothing reported. */
  readonly model: string | null;
  readonly cost: FactoryCost;
  readonly tokens: number;
  readonly unpriced: boolean;
}

export interface FactoryCostGroup {
  readonly key: string;
  readonly taskNumber: number | null;
  readonly stageNumber: number | null;
  readonly cost: FactoryCost;
  readonly tokens: number;
  readonly lines: ReadonlyArray<FactoryCostLine>;
}

export interface FactoryModelCost {
  readonly model: string;
  readonly cost: FactoryCost;
  readonly tokens: number;
  readonly unpriced: boolean;
}

type CostedUsage = Pick<FactoryThreadUsage, "gap" | "rows">;

const tokenCount = (usage: ReadonlyArray<CostedUsage>) =>
  usage.reduce(
    (total, { rows }) =>
      rows.reduce(
        (sum, { tokens }) =>
          tokens === null
            ? sum
            : sum +
              tokens.uncachedInputTokens +
              tokens.cachedInputTokens +
              tokens.cacheCreationTokens +
              // Reasoning is part of the output.
              tokens.outputTokens,
        total,
      ),
    0,
  );

/** Orders by money; amounts in different currencies are not converted, only the largest counts. */
export const costSize = ({ amounts }: FactoryCost) =>
  amounts.reduce((most, { amount }) => Math.max(most, amount), 0);

const byCost = (
  a: { readonly cost: FactoryCost; readonly tokens: number },
  b: { readonly cost: FactoryCost; readonly tokens: number },
) => costSize(b.cost) - costSize(a.cost) || b.tokens - a.tokens;

function groupBy<A>(
  entries: ReadonlyArray<A>,
  key: (entry: A) => string,
): ReadonlyArray<readonly [string, ReadonlyArray<A>]> {
  const groups = new Map<string, Array<A>>();
  for (const entry of entries) {
    const held = groups.get(key(entry));
    if (held === undefined) groups.set(key(entry), [entry]);
    else held.push(entry);
  }
  return [...groups];
}

/** Every row lands in exactly one line of one group, so the parts add up to the total. */
export function costByTask(
  usage: ReadonlyArray<FactoryThreadUsage>,
): ReadonlyArray<FactoryCostGroup> {
  return groupBy(usage, ({ stageNumber, taskNumber }) =>
    taskNumber !== null
      ? `task:${taskNumber}`
      : stageNumber !== null
        ? `stage:${stageNumber}`
        : "orchestrator",
  )
    .map(([key, entries]): FactoryCostGroup => {
      const parts = entries.flatMap(({ gap, role, rows }) => [
        ...rows.map((row) => ({ role, model: row.model as string | null, gap: null, rows: [row] })),
        ...(gap === null ? [] : [{ role, model: null, gap, rows: [] }]),
      ]);
      return {
        key,
        taskNumber: entries[0]!.taskNumber,
        stageNumber: entries[0]!.stageNumber,
        cost: factoryCost(entries),
        tokens: tokenCount(entries),
        lines: groupBy(parts, ({ model, role }) => `${role}:${model ?? ""}`)
          .map(([lineKey, lineParts]): FactoryCostLine => ({
            key: lineKey,
            role: lineParts[0]!.role,
            model: lineParts[0]!.model,
            cost: factoryCost(lineParts),
            tokens: tokenCount(lineParts),
            unpriced: hasUnpriced(lineParts),
          }))
          .toSorted(byCost),
      };
    })
    .toSorted(byCost);
}

export function costByModel(
  usage: ReadonlyArray<FactoryThreadUsage>,
): ReadonlyArray<FactoryModelCost> {
  return groupBy(
    usage.flatMap(({ rows }) => rows),
    ({ model }) => model,
  )
    .map(([model, rows]): FactoryModelCost => {
      const entries = [{ gap: null, rows }];
      return {
        model,
        cost: factoryCost(entries),
        tokens: tokenCount(entries),
        unpriced: hasUnpriced(entries),
      };
    })
    .toSorted(byCost);
}

const hasUnpriced = (usage: ReadonlyArray<CostedUsage>) =>
  usage.some(({ rows }) => rows.some(({ costSource }) => costSource === "unpriced"));

export function usageGaps(
  usage: ReadonlyArray<Pick<FactoryThreadUsage, "gap">>,
): ReadonlySet<FactoryUsageGap> {
  return new Set(usage.flatMap(({ gap }) => (gap === null ? [] : [gap])));
}

/** One criterion per line, as the task form shows them. */
export const parseCriteria = (text: string): ReadonlyArray<string> =>
  text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter((line) => line !== "");
