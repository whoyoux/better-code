import type { FactorySnapshot } from "@better-code/contracts";
import { expect, it } from "vite-plus/test";

import { factoryReport, suggestedCostLimit } from "./factoryReport.logic";

it("reports what is in the result and what is not", () => {
  const task = (number: number, stageNumber: number, column: string, cancelled = false) => ({
    number,
    stageNumber,
    position: 10 - number,
    column,
    cancelled,
  });
  const attempt = (taskNumber: number, ordinal: number, outcome: string, startedAt: string) => ({
    taskNumber,
    ordinal,
    outcome,
    startedAt,
  });
  // Only the fields that the report reads.
  const snapshot = {
    factory: { endedAt: "2026-12-27T11:00:00.000Z" },
    stages: [{ number: 1 }, { number: 2 }],
    tasks: [task(1, 1, "done"), task(2, 1, "done"), task(3, 1, "todo", true), task(4, 2, "review")],
    attempts: [
      attempt(1, 1, "test_failed", "2026-12-27T10:00:00.000Z"),
      attempt(1, 2, "passed", "2026-12-27T10:20:00.000Z"),
      attempt(2, 1, "passed", "2026-12-27T10:05:00.000Z"),
    ],
    findings: [
      { number: 1, status: "fixed" },
      { number: 2, status: "open" },
    ],
  } as unknown as FactorySnapshot;

  const report = factoryReport(snapshot);
  expect(
    report.stages.map(({ stage, tasks }) => [
      stage.number,
      ...tasks.map(({ attempt, task }) => `${task.number}/${attempt?.ordinal}`),
    ]),
  ).toEqual([[1, "2/1", "1/2"]]);
  expect([report.doneTasks, report.plannedTasks]).toEqual([2, 3]);
  expect(report.skipped.map(({ number }) => number)).toEqual([3, 4]);
  expect(report.openFindings.map(({ number }) => number)).toEqual([2]);
  expect(report.tookMs).toBe(60 * 60_000);
});

it("suggests a limit above what was already spent", () => {
  expect(suggestedCostLimit(10, 10.4)).toBe(16);
  expect(suggestedCostLimit(0.5, 0.52)).toBe(1);
});
