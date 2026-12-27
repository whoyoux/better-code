import { getClientSettings } from "../hooks/useSettings";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../threadNotifications";
import { toastManager } from "../components/ui/toast";

/**
 * Tells the user that something outside a single thread's turn happened, as the notification
 * settings ask: a sound, a toast in a focused window, or a desktop notification otherwise.
 */
export function presentAppNotification(input: {
  readonly kind: "completion" | "input";
  readonly title: string;
  readonly body: string;
  /** Replaces an earlier desktop notification with the same tag. */
  readonly tag: string;
  readonly actionLabel: string;
  readonly open: () => void;
  /** The user is looking at it, so a toast would say nothing new. */
  readonly inView?: boolean;
}) {
  const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
  const focused = document.visibilityState === "visible" && document.hasFocus();
  if (hasNotificationSound(notificationMode)) {
    void playNotificationSound(input.kind, () =>
      hasNotificationSound(getClientSettings().notificationMode),
    );
  }
  if (focused) {
    if (!inAppNotificationsEnabled || input.inView === true) return;
    const id: ReturnType<typeof toastManager.add> = toastManager.add({
      type: input.kind === "completion" ? "success" : "warning",
      title: input.title,
      description: input.body,
      data: { hideCopyButton: true },
      actionProps: {
        children: input.actionLabel,
        onClick: () => {
          toastManager.close(id);
          input.open();
        },
      },
    });
    return;
  }
  if (
    !hasDesktopNotifications(notificationMode) ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  ) {
    return;
  }
  try {
    const notification = new Notification(input.title, {
      body: input.body,
      tag: input.tag,
      silent: true,
    });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      input.open();
    });
  } catch {
    // Some browsers expose Notification but reject desktop presentation.
  }
}
