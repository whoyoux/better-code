import type { EnvironmentId, WorkflowRun } from "@better-code/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { serverEnvironment } from "../../state/server";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../../threadNotifications";
import { toastManager } from "../ui/toast";
import { workflowEnvironmentIdsAtom } from "./useWorkflowEnvironmentIds";

export function createWorkflowCompletionObserver(
  notify: (run: WorkflowRun) => void,
  startedAt = Date.now(),
) {
  let observed = false;
  let finishedThrough = startedAt;
  let idsAtWatermark = new Set<string>();
  let active = new Set<string>();

  return (runs: readonly WorkflowRun[]) => {
    let newest = finishedThrough;
    let newestIds = new Set(idsAtWatermark);
    const nextActive = new Set<string>();
    for (const run of runs) {
      if (run.parentRunId !== null) continue;
      if (run.endedAt === null) {
        nextActive.add(run.runId);
        continue;
      }
      const endedAt = Date.parse(run.endedAt);
      if (!Number.isFinite(endedAt)) continue;
      if (
        observed &&
        run.status === "completed" &&
        (active.has(run.runId) ||
          endedAt > finishedThrough ||
          (endedAt === finishedThrough && !idsAtWatermark.has(run.runId)))
      ) {
        notify(run);
      }
      if (endedAt > newest) {
        newest = endedAt;
        newestIds = new Set([run.runId]);
      } else if (endedAt === newest) {
        newestIds.add(run.runId);
      }
    }
    observed = true;
    finishedThrough = newest;
    idsAtWatermark = newestIds;
    active = nextActive;
  };
}

export function startWorkflowNotifications(registry: AtomRegistry.AtomRegistry, router: AnyRouter) {
  const watchers = new Map<EnvironmentId, () => void>();
  const present = (environmentId: EnvironmentId, run: WorkflowRun) => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const focused = document.visibilityState === "visible" && document.hasFocus();
    const title = m(msg("Workflow completed"));
    const open = () =>
      void router.navigate({ to: "/workflows", search: { env: environmentId, run: run.runId } });
    if (hasNotificationSound(notificationMode)) {
      void playNotificationSound("completion", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    if (focused && inAppNotificationsEnabled) {
      const id: ReturnType<typeof toastManager.add> = toastManager.add({
        type: "success",
        title,
        description: run.title,
        data: { hideCopyButton: true },
        actionProps: {
          children: m(msg("Open workflow")),
          onClick: () => {
            toastManager.close(id);
            open();
          },
        },
      });
    } else if (
      !focused &&
      hasDesktopNotifications(notificationMode) &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        const notification = new Notification(title, {
          body: run.title,
          tag: `workflow-${environmentId}-${run.runId}`,
          silent: true,
        });
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          void window.desktopBridge?.revealWindow().catch(() => undefined);
          open();
        });
      } catch {
        // Some browsers expose Notification but reject desktop presentation.
      }
    }
  };

  const sync = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const enabled = inAppNotificationsEnabled || notificationMode !== "off";
    const environmentIds = new Set(enabled ? registry.get(workflowEnvironmentIdsAtom) : []);
    for (const [environmentId, stop] of watchers) {
      if (environmentIds.has(environmentId)) continue;
      stop();
      watchers.delete(environmentId);
    }
    for (const environmentId of environmentIds) {
      if (watchers.has(environmentId)) continue;
      const observe = createWorkflowCompletionObserver((run) => present(environmentId, run));
      const stop = registry.subscribe(
        serverEnvironment.workflowsLive({ environmentId, input: {} }),
        (result) => {
          if (result._tag === "Success") observe(result.value.runs);
        },
        { immediate: true },
      );
      watchers.set(environmentId, stop);
    }
  };

  const stopSettings = subscribeClientSettings(sync);
  const stopEnvironments = registry.subscribe(workflowEnvironmentIdsAtom, sync);
  sync();
  return () => {
    stopSettings();
    stopEnvironments();
    for (const stop of watchers.values()) stop();
  };
}
