import type {
  FactoryAttempt,
  FactoryFinding,
  FactorySnapshot,
  FactoryStage,
  FactoryTask,
} from "@better-code/contracts";

import { stageTasks } from "./factoryBoard.logic";

export interface FactoryReportTask {
  readonly task: FactoryTask;
  /** The attempt whose work is in the result. */
  readonly attempt: FactoryAttempt | undefined;
}

export interface FactoryReport {
  readonly stages: ReadonlyArray<{
    readonly stage: FactoryStage;
    readonly tasks: ReadonlyArray<FactoryReportTask>;
  }>;
  readonly doneTasks: number;
  /** Without the tasks that were taken out of the plan, as everywhere else. */
  readonly plannedTasks: number;
  /** Planned but not in the result: removed on the way, or never finished. */
  readonly skipped: ReadonlyArray<FactoryTask>;
  readonly openFindings: ReadonlyArray<FactoryFinding>;
  /** From the first agent to the end. Null when no agent ran. */
  readonly tookMs: number | null;
}

export function factoryReport({
  attempts,
  factory,
  findings,
  stages,
  tasks,
}: FactorySnapshot): FactoryReport {
  const done = tasks.filter(({ cancelled, column }) => !cancelled && column === "done");
  const starts = attempts.map(({ startedAt }) => Date.parse(startedAt));
  return {
    stages: stages
      .map((stage) => ({
        stage,
        tasks: stageTasks(done, stage.number).map((task) => ({
          task,
          attempt: attempts.findLast(
            ({ outcome, taskNumber }) => taskNumber === task.number && outcome === "passed",
          ),
        })),
      }))
      .filter((stage) => stage.tasks.length > 0),
    doneTasks: done.length,
    plannedTasks: tasks.filter(({ cancelled }) => !cancelled).length,
    skipped: tasks.filter((task) => !done.includes(task)),
    openFindings: findings.filter(({ status }) => status === "open"),
    tookMs:
      starts.length === 0 || factory.endedAt === null
        ? null
        : Date.parse(factory.endedAt) - Math.min(...starts),
  };
}

/** A limit with room for about half as much again, in whole dollars. */
export function suggestedCostLimit(limitUsd: number, spentUsd: number): number {
  return Math.ceil(Math.max(limitUsd, spentUsd) * 1.5);
}
