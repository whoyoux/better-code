import type { EnvironmentId, FactoryView } from "@better-code/contracts";
import { formatDuration } from "@better-code/shared/orchestrationTimingCopy";
import { T, useGT, useMessages, Var } from "gt-react";
import type { ReactNode } from "react";

import { FactoryCostButton } from "./FactoryCost";
import { FactoryFindings } from "./FactoryFindings";
import { factoryReport } from "./factoryReport.logic";
import { FactoryResultActions } from "./FactoryResultActions";
import type { SendFactoryCommand } from "./factoryState";

/** What an ended factory leaves behind, and where it can go from here. */
export function FactoryReport({
  view,
  environmentId,
  send,
  onOpenTask,
}: {
  readonly view: FactoryView;
  readonly environmentId: EnvironmentId;
  readonly send: SendFactoryCommand;
  readonly onOpenTask: (number: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { doneTasks, openFindings, plannedTasks, skipped, stages, tookMs } = factoryReport(view);
  const { factory } = view;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-5 text-sm">
        <header className="space-y-3">
          <h2 className="text-lg font-semibold wrap-anywhere">{factory.title}</h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
            <span className="tabular-nums">
              <T>
                <Var>{doneTasks}</Var> of <Var>{plannedTasks}</Var> tasks done
              </T>
            </span>
            {tookMs === null ? null : (
              <span className="tabular-nums">
                <T context="how long the factory worked, a duration follows">
                  Took <Var>{formatDuration(tookMs, messages)}</Var>
                </T>
              </span>
            )}
            <FactoryCostButton
              usage={view.usage}
              tasks={view.tasks}
              limitUsd={factory.costLimitUsd}
            />
          </div>
          {factory.workspace === null || doneTasks === 0 ? null : (
            <FactoryResultActions
              factory={factory}
              workspace={factory.workspace}
              environmentId={environmentId}
            />
          )}
        </header>

        {stages.map(({ stage, tasks }) => (
          <Section key={stage.number} title={`${stage.number}. ${stage.title}`}>
            <ul className="divide-y rounded-lg border">
              {tasks.map(({ attempt, task }) => (
                <li key={task.number}>
                  <button
                    type="button"
                    className="block w-full cursor-pointer space-y-1 px-3 py-2.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => onOpenTask(task.number)}
                  >
                    <span className="block font-medium wrap-anywhere">
                      <span className="me-1.5 font-normal text-muted-foreground tabular-nums">
                        #{task.number}
                      </span>
                      {task.title}
                    </span>
                    {attempt?.workSummary ? (
                      <span className="line-clamp-3 wrap-anywhere">{attempt.workSummary}</span>
                    ) : null}
                    {attempt?.testSummary ? (
                      <span className="line-clamp-3 text-muted-foreground wrap-anywhere">
                        <T context="how a finished task was tested, a summary follows">
                          Tested: <Var>{attempt.testSummary}</Var>
                        </T>
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
            {stage.checkSummary === null ? null : (
              <p className="px-3 whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                <T context="how a stage was tested as a whole, a summary follows">
                  The whole stage: <Var>{stage.checkSummary}</Var>
                </T>
              </p>
            )}
          </Section>
        ))}

        {skipped.length === 0 ? null : (
          <Section title={gt`Not done`}>
            <ul className="divide-y rounded-lg border">
              {skipped.map((task) => (
                <li
                  key={task.number}
                  className="flex items-baseline gap-1.5 px-3 py-2 text-muted-foreground"
                >
                  <span className="tabular-nums">#{task.number}</span>
                  <span className="min-w-0 flex-1 wrap-anywhere">{task.title}</span>
                  <span className="shrink-0 text-xs">
                    {task.cancelled ? (
                      <T context="a task was taken out of the plan">Removed</T>
                    ) : (
                      <T context="a task the factory did not finish">Not finished</T>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {openFindings.length === 0 ? null : (
          <Section title={gt`Review comments left open`}>
            <FactoryFindings
              findings={openFindings}
              canCommand={false}
              send={send}
              onOpenFile={null}
            />
          </Section>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-medium wrap-anywhere">{title}</h3>
      {children}
    </section>
  );
}
