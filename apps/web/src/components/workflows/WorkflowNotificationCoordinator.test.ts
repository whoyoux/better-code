import type { WorkflowRun } from "@better-code/contracts";
import { expect, it, vi } from "vite-plus/test";

import { createWorkflowCompletionObserver } from "./WorkflowNotificationCoordinator";

it("announces top-level workflows completed since the first snapshot once", () => {
  const notify = vi.fn();
  const started = Date.parse("2026-09-13T07:00:00.000Z");
  const observe = createWorkflowCompletionObserver(notify, started);
  const at = (offset: number) => new Date(started + offset).toISOString();
  const running: WorkflowRun = {
    runId: "plan",
    workflow: "plan",
    version: 1,
    title: "Plan the change",
    status: "running",
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: at(-1000),
    updatedAt: at(0),
    endedAt: null,
  };
  const old = { ...running, runId: "old", status: "completed", endedAt: at(-100) } as const;
  const completed = { ...running, status: "completed", endedAt: at(10) } as const;
  const fast = { ...completed, runId: "fast" };
  const nested = { ...completed, runId: "nested", parentRunId: running.runId };
  const stopped = { ...completed, runId: "stopped", status: "stopped" } as const;

  observe([running, old]);
  expect(notify).not.toHaveBeenCalled();
  observe([completed, old, fast, nested, stopped]);
  observe([completed, old, nested, stopped]);
  observe([completed, old, fast, nested, stopped]);
  expect(notify.mock.calls).toEqual([[completed], [fast]]);
});
