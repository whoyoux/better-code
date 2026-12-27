import { FactoryIcon } from "lucide-react";
import { T } from "gt-react";

import { ComposerControl } from "../chat/ComposerControl";
import { ComposerContextLabel } from "../ComposerContextLabel";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Makes the new thread an orchestrator that plans the work and runs it on a board. */
export function ComposerFactoryToggle({
  pressed,
  onPressedChange,
}: {
  readonly pressed: boolean;
  readonly onPressedChange: (pressed: boolean) => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <ComposerControl
          size="xs"
          className="min-w-0 shrink-0"
          aria-pressed={pressed}
          onClick={() => onPressedChange(!pressed)}
          data-composer-context-control
        />
      }
      label={
        <T>Plan this as stages and tasks, and let agents build, test and review them on a board</T>
      }
    >
      <FactoryIcon aria-hidden="true" className="size-3" />
      <ComposerContextLabel>
        <T context="switch that starts an AI Factory with the next message">Factory</T>
      </ComposerContextLabel>
    </SharedTooltipTrigger>
  );
}
