import {
  factoryCost,
  type FactoryThreadUsage,
  type FactoryUsageRow,
  type FactoryTask,
  ThreadId,
} from "@better-code/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  blockingTasks,
  costByModel,
  costByTask,
  factoryColumns,
  parseCriteria,
  usageGaps,
} from "./factoryBoard.logic";

const row = (model: string, amount: number, over: Partial<FactoryUsageRow> = {}) => ({
  sessionId: "session",
  attempt: 1,
  model,
  tokens: {
    uncachedInputTokens: 100,
    cachedInputTokens: 200,
    cacheCreationTokens: 30,
    outputTokens: 20,
    reasoningTokens: 15,
  },
  amount,
  currency: "USD",
  costSource: "providerReported" as const,
  ...over,
});
const usage = (
  thread: string,
  over: Partial<FactoryThreadUsage> & Pick<FactoryThreadUsage, "role" | "rows">,
): FactoryThreadUsage => ({
  threadId: ThreadId.make(thread),
  agentThreadId: ThreadId.make(thread),
  taskNumber: null,
  stageNumber: null,
  source: "history",
  gap: null,
  readAt: "2026-12-27T15:00:00.000Z",
  ...over,
});

const spent = [
  usage("orchestrator", { role: "orchestrator", rows: [row("opus", 0.6312)] }),
  usage("worker", {
    role: "worker",
    taskNumber: 3,
    stageNumber: 2,
    rows: [row("sonnet", 0.5214), row("sonnet", 0.2433, { attempt: 2 })],
  }),
  usage("reviewer", {
    role: "reviewer",
    taskNumber: 3,
    stageNumber: 2,
    rows: [row("opus", 0.2107)],
  }),
  usage("stage-test", {
    role: "tester",
    stageNumber: 1,
    rows: [row("haiku", 0.0388, { costSource: "modelPriced" })],
  }),
  usage("broken", {
    role: "worker",
    taskNumber: 6,
    stageNumber: 2,
    rows: [row("mystery", 0, { costSource: "unpriced" })],
    gap: "interrupted",
  }),
];
const dollars = (cost: ReturnType<typeof factoryCost>) => cost.amounts[0]?.amount ?? 0;

describe("cost breakdown", () => {
  it("adds up to the total, whichever way it is split", () => {
    const total = dollars(factoryCost(spent));
    const sum = (parts: ReadonlyArray<{ readonly cost: ReturnType<typeof factoryCost> }>) =>
      parts.reduce((all, { cost }) => all + dollars(cost), 0);

    expect(total).toBeCloseTo(1.6454, 10);
    expect(sum(costByTask(spent))).toBeCloseTo(total, 10);
    expect(sum(costByModel(spent))).toBeCloseTo(total, 10);
    for (const group of costByTask(spent)) {
      expect(sum(group.lines)).toBeCloseTo(dollars(group.cost), 10);
    }
  });

  it("joins the attempts of a task and puts what cost the most first", () => {
    const groups = costByTask(spent);

    expect(groups.map(({ key }) => key)).toEqual(["task:3", "orchestrator", "stage:1", "task:6"]);
    expect(groups[0]!.lines.map(({ role, model, tokens }) => [role, model, tokens])).toEqual([
      ["worker", "sonnet", 700],
      ["reviewer", "opus", 350],
    ]);
  });

  it("never shows usage without a price as free", () => {
    const broken = costByTask(spent).at(-1)!;

    expect(broken.cost).toEqual({ amounts: [], atLeast: true, approximate: false });
    expect(broken.lines.map(({ model, unpriced }) => [model, unpriced])).toEqual([
      ["mystery", true],
      [null, false],
    ]);
    expect(factoryCost(spent)).toMatchObject({ atLeast: true, approximate: true });
    expect(usageGaps(spent)).toEqual(new Set(["interrupted"]));
  });
});

describe("board", () => {
  const task = (number: number, column: FactoryTask["column"], dependsOn: number[] = []) =>
    ({ number, column, dependsOn }) as unknown as FactoryTask;
  const columns = (reviewMode: "per_task" | "per_stage", tasks: ReadonlyArray<FactoryTask>) =>
    factoryColumns({ factory: { reviewMode } as never, tasks }).includes("review");

  it("has a Review column while a task can be in it", () => {
    expect(columns("per_task", [])).toBe(true);
    expect(columns("per_stage", [task(1, "todo")])).toBe(false);
    expect(columns("per_stage", [task(1, "review")])).toBe(true);
  });

  it("lists only unfinished dependencies", () => {
    const tasks = [task(1, "done"), task(2, "review"), task(3, "todo", [1, 2])];

    expect(blockingTasks(tasks, tasks[2]!)).toEqual([2]);
  });
});

it("reads one criterion per line, with or without bullets", () => {
  expect(parseCriteria("- One\n\n  * Two \nThree-part")).toEqual(["One", "Two", "Three-part"]);
});
