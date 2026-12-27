import type { FactorySummary } from "@better-code/contracts";
import { expect, it, vi } from "vite-plus/test";

import { createFactoryObserver } from "./factoryNotifications.logic";

it("announces new things to decide and the end, but not what was there before", () => {
  const notify = vi.fn();
  const observe = createFactoryObserver(notify);
  const running = { id: "a", status: "running", waiting: 1 } as FactorySummary;
  const look = (...factories: ReadonlyArray<Partial<FactorySummary>>) => {
    notify.mockClear();
    observe(factories.map((patch) => ({ ...running, ...patch })));
    return notify.mock.calls.map(([factory, news]) => `${factory.id} ${news}`);
  };

  expect(look({}, { id: "old" as never, status: "completed" })).toEqual([]);
  expect(look({ waiting: 2 })).toEqual(["a waiting"]);
  expect(look({ waiting: 1 })).toEqual([]);
  expect(look({ waiting: 1 }, { id: "b" as never, status: "planning", waiting: 0 })).toEqual([]);
  // The orchestrator's reply announces a plan.
  expect(look({ waiting: 1 }, { id: "b" as never, status: "planning", waiting: 1 })).toEqual([]);
  expect(look({ status: "completed", waiting: 0 })).toEqual(["a completed"]);
  expect(look({ status: "completed", waiting: 0 })).toEqual([]);
});
