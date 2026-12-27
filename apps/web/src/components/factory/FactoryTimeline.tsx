import type { EnvironmentId, FactoryEvent, FactoryView } from "@better-code/contracts";
import { formatModelSlugName } from "@better-code/shared/model";
import { T, useMessages } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import type { MessageResolver } from "../../i18n/messages";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import {
  FACTORY_ATTENTION_LABELS,
  FACTORY_EVENT_LABELS,
  FACTORY_FINDING_RESULT_LABELS,
  FACTORY_REQUEST_LABELS,
} from "./factoryCopy";
import { useFactoryTimeline } from "./factoryState";

/** What an event says beyond its kind. Codes the server stores are put into words. */
function eventDetail({ detail, kind }: FactoryEvent, messages: MessageResolver): string | null {
  if (detail === null || detail === "") return null;
  const word = (labels: Readonly<Record<string, Parameters<MessageResolver>[0]>>) =>
    labels[detail] === undefined ? null : messages(labels[detail]);
  switch (kind) {
    case "settings_changed":
    // The removed task is still named by its number and title.
    case "task_removed":
      return null;
    case "task_started":
      return formatModelSlugName(detail);
    case "task_attention":
      return word({ ...FACTORY_ATTENTION_LABELS, ...FACTORY_REQUEST_LABELS });
    case "finding_resolved":
      return word(FACTORY_FINDING_RESULT_LABELS);
    default:
      return detail;
  }
}

/** Everything that happened in the factory, newest first. */
export function FactoryTimeline({
  view,
  environmentId,
  onOpenTask,
}: {
  readonly view: FactoryView;
  readonly environmentId: EnvironmentId;
  readonly onOpenTask: (number: number) => void;
}) {
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { data: events, error } = useFactoryTimeline(environmentId, view.factory.id);
  if (events === null) {
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        {error ?? <T>Loading the timeline…</T>}
      </p>
    );
  }
  return (
    <ol className="min-h-0 flex-1 divide-y overflow-y-auto px-4">
      {events.toReversed().map((event) => {
        const detail = eventDetail(event, messages);
        const task = view.tasks.find(({ number }) => number === event.taskNumber);
        const stage = view.stages.find(({ number }) => number === event.stageNumber);
        return (
          <li key={event.sequence} className="space-y-0.5 py-2 text-sm">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 font-medium">
                {messages(FACTORY_EVENT_LABELS[event.kind])}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {event.actor === "user" ? (
                  <T context="the user did this">You</T>
                ) : event.actor === "orchestrator" ? (
                  <T context="role of an agent, which did this">Orchestrator</T>
                ) : null}
                {event.actor === "system" ? "" : " · "}
                <time dateTime={event.occurredAt}>
                  {formatDayAwareTimestamp(
                    event.occurredAt,
                    timestampFormat,
                    undefined,
                    undefined,
                    messages,
                  )}
                </time>
              </span>
            </div>
            {event.taskNumber !== null ? (
              task === undefined || task.cancelled ? (
                <p className="truncate text-xs text-muted-foreground">
                  {`#${event.taskNumber} ${task?.title ?? ""}`}
                </p>
              ) : (
                <button
                  type="button"
                  className="block max-w-full cursor-pointer truncate rounded-sm text-xs outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => onOpenTask(task.number)}
                >
                  {`#${task.number} ${task.title}`}
                </button>
              )
            ) : stage === undefined ? null : (
              <p className="truncate text-xs text-muted-foreground">
                {`${stage.number}. ${stage.title}`}
              </p>
            )}
            {detail === null ? null : (
              <p className="line-clamp-4 text-xs whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                {detail}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
