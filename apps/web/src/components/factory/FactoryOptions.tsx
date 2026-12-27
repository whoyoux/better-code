import type {
  EnvironmentId,
  FactoryAutonomy,
  FactoryReviewMode,
  FactoryView,
} from "@better-code/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PlayIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { factoryReasonText } from "./factoryCopy";
import { FactoryCostLimitField, FactoryCostLimitNote } from "./FactoryCostLimit";
import { FactoryModelsDialog } from "./FactoryModelsDialog";
import type { SendFactoryCommand } from "./factoryState";

interface FactoryOptionsProps {
  readonly view: FactoryView;
  readonly environmentId: EnvironmentId;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
}

function FactoryOptionControls({ view, environmentId, canCommand, send }: FactoryOptionsProps) {
  const gt = useGT();
  const [modelsOpen, setModelsOpen] = useState(false);
  const { factory, tasks } = view;
  const rules = Object.keys(factory.modelRules).length;
  const reviewLabels: Record<FactoryReviewMode, string> = {
    per_task: gt({ context: "when code is reviewed" })`Each task`,
    per_stage: gt({ context: "when code is reviewed" })`Each stage`,
    off: gt({ context: "when code is reviewed" })`Off`,
  };
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">
          <T context="what the factory does after each stage">After a stage</T>
        </span>
        <ToggleGroup
          aria-label={gt`After a stage`}
          value={[factory.autonomy]}
          onValueChange={([next]) => {
            if (next !== undefined && next !== factory.autonomy) {
              void send({ type: "settings.update", patch: { autonomy: next as FactoryAutonomy } });
            }
          }}
        >
          <ToggleGroupItem value="stop_after_stage" disabled={!canCommand}>
            <T context="after a stage, wait for the user">Ask me</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="run_to_end" disabled={!canCommand}>
            <T context="after a stage, start the next one">Keep going</T>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">
          <T context="AI models">Models</T>
        </span>
        <Button size="xs" variant="outline" onClick={() => setModelsOpen(true)}>
          {rules === 0 ? <T>Orchestrator picks</T> : <T>My rules</T>}
        </Button>
        <FactoryModelsDialog
          open={modelsOpen}
          onOpenChange={setModelsOpen}
          environmentId={environmentId}
          factory={factory}
          tasks={tasks}
          disabled={!canCommand}
          send={send}
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">
          <T context="code review">Review</T>
        </span>
        <Select
          value={factory.reviewMode}
          items={reviewLabels}
          disabled={!canCommand}
          onValueChange={(next) => {
            if (next !== null && next !== factory.reviewMode) {
              void send({ type: "settings.update", patch: { reviewMode: next } });
            }
          }}
        >
          <SelectTrigger size="xs" variant="ghost" aria-label={gt`When code is reviewed`}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false} matchTriggerWidth={false}>
            {(["per_task", "per_stage", "off"] as const).map((mode) => (
              <SelectItem key={mode} value={mode}>
                {reviewLabels[mode]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      <FactoryCostLimitField view={view} canCommand={canCommand} send={send} />
    </>
  );
}

/** The same options once the factory runs. */
export function FactoryOptionsButton(props: FactoryOptionsProps) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="icon-xs" variant="ghost" aria-label={gt`Factory options`} />}
      >
        <SlidersHorizontalIcon />
      </PopoverTrigger>
      <PopoverPopup align="end">
        <div className="flex flex-col items-start gap-3">
          <FactoryOptionControls {...props} />
          <FactoryCostLimitNote view={props.view} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Under the plan: how it will run, and the button that starts it. */
export function FactoryRunBar(props: FactoryOptionsProps) {
  const messages = useMessages();
  const [starting, setStarting] = useState(false);
  const { startProblem } = props.view;
  return (
    <div className="shrink-0 space-y-2 border-t px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <FactoryOptionControls {...props} />
        <div className="ms-auto">
          <Button
            size="sm"
            disabled={!props.canCommand || starting || startProblem !== null}
            onClick={() => {
              setStarting(true);
              void props.send({ type: "factory.start" }).finally(() => setStarting(false));
            }}
          >
            <PlayIcon />
            <T context="start an AI Factory">Run</T>
          </Button>
        </div>
      </div>
      <FactoryCostLimitNote view={props.view} />
      <p className="text-xs text-muted-foreground">
        {startProblem === null ? (
          <T>
            Agents start from your last commit and work on a branch of their own. Changes you have
            not committed are not included.
          </T>
        ) : (
          factoryReasonText(startProblem, messages)
        )}
      </p>
    </div>
  );
}
