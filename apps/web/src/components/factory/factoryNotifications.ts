import type { EnvironmentId, FactorySummary } from "@better-code/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { presentAppNotification } from "../../lib/appNotification";
import { serverEnvironment } from "../../state/server";
import { createFactoryObserver, type FactoryNews } from "./factoryNotifications.logic";
import { factoryEnvironmentIdsAtom } from "./factoryState";

/** Says when a factory waits for the user or is done, wherever in the app the user is. */
export function startFactoryNotifications(registry: AtomRegistry.AtomRegistry, router: AnyRouter) {
  const watchers = new Map<EnvironmentId, () => void>();

  const present = (environmentId: EnvironmentId, factory: FactorySummary, news: FactoryNews) => {
    const params = { environmentId, threadId: factory.orchestratorThreadId };
    const shown = (router.state.matches.at(-1)?.params ?? {}) as Partial<typeof params>;
    presentAppNotification({
      kind: news === "completed" ? "completion" : "input",
      title: news === "completed" ? m(msg("Factory completed")) : m(msg("Factory waits for you")),
      body: factory.title,
      tag: `factory-${factory.id}`,
      actionLabel: m(msg("Open factory")),
      open: () => void router.navigate({ to: "/$environmentId/$threadId", params }),
      inView: shown.environmentId === environmentId && shown.threadId === params.threadId,
    });
  };

  const sync = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const enabled = inAppNotificationsEnabled || notificationMode !== "off";
    const environmentIds = new Set(enabled ? registry.get(factoryEnvironmentIdsAtom) : []);
    for (const [environmentId, stop] of watchers) {
      if (environmentIds.has(environmentId)) continue;
      stop();
      watchers.delete(environmentId);
    }
    for (const environmentId of environmentIds) {
      if (watchers.has(environmentId)) continue;
      const observe = createFactoryObserver((factory, news) =>
        present(environmentId, factory, news),
      );
      const stop = registry.subscribe(
        serverEnvironment.factoriesLive({ environmentId, input: {} }),
        (result) => {
          if (result._tag === "Success") observe(result.value);
        },
        { immediate: true },
      );
      watchers.set(environmentId, stop);
    }
  };

  const stopSettings = subscribeClientSettings(sync);
  const stopEnvironments = registry.subscribe(factoryEnvironmentIdsAtom, sync);
  sync();
  return () => {
    stopSettings();
    stopEnvironments();
    for (const stop of watchers.values()) stop();
  };
}
