import type { FactoryId, FactorySummary } from "@better-code/contracts";

export type FactoryNews = "waiting" | "completed";

/** Tells what changed since the last look. The first look only learns how things are. */
export function createFactoryObserver(
  notify: (factory: FactorySummary, news: FactoryNews) => void,
) {
  let held: ReadonlyMap<FactoryId, FactorySummary> | null = null;
  return (factories: ReadonlyArray<FactorySummary>) => {
    const before = held;
    held = new Map(factories.map((factory) => [factory.id, factory]));
    if (before === null) return;
    for (const factory of factories) {
      const last = before.get(factory.id);
      if (last === undefined) continue;
      if (factory.status === "completed" && last.status !== "completed") {
        notify(factory, "completed");
      } else if (factory.status !== "planning" && factory.waiting > last.waiting) {
        // A plan to approve comes with the orchestrator's reply, which its thread announces.
        notify(factory, "waiting");
      }
    }
  };
}
