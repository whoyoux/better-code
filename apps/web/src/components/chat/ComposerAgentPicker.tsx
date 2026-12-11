import { selectableProviderOptionChoices } from "@better-code/client-runtime/model-traits";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { useRef } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { ComposerControl, ComposerControlIcon, type ComposerControlSize } from "./ComposerControl";
import { agentDescriptorOf } from "./ComposerAgentPicker.logic";
import { useComposerMenuProps } from "./composerEventScope";
import { type TraitsSelectionInput, useTraitsSelection } from "./TraitsPicker";
import { useComposerMenuState } from "./useComposerMenuState";

/** Sits beside the model trigger, so switching agents takes one click instead of opening the model picker. */
export function ComposerAgentPicker(props: {
  traits: TraitsSelectionInput | null;
  size: ComposerControlSize;
  disabled?: boolean;
  hidden?: boolean;
}) {
  if (!props.traits) return null;
  return <AgentMenu {...props} traits={props.traits} />;
}

function AgentMenu(props: {
  traits: TraitsSelectionInput;
  size: ComposerControlSize;
  disabled?: boolean;
  hidden?: boolean;
}) {
  const gt = useGT();
  const traits = useTraitsSelection(props.traits);
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const popupRef = useRef<HTMLDivElement>(null);
  const descriptor = traits.modelIsUnavailable ? null : agentDescriptorOf(traits.selectDescriptors);
  if (!descriptor) return null;
  const choices = selectableProviderOptionChoices(descriptor);
  const value = traits.selectValue(descriptor);
  const current = choices.find((choice) => choice.id === value)?.label ?? value ?? "";
  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) return;
        popupRef.current
          ?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')
          ?.focus({ preventScroll: true });
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              disabled={props.disabled}
              render={
                <ComposerControl
                  size={props.size}
                  data-composer-agent-picker
                  className="min-w-0 shrink ps-1.5"
                  aria-label={gt`${{ option: descriptor.label }}: ${{ value: current }}`}
                />
              }
            />
          }
        >
          <ComposerControlIcon icon={BotIcon} size={props.size} />
          <span data-composer-control-label className="max-w-32 truncate">
            {current}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="top">{descriptor.label}</TooltipPopup>
      </Tooltip>
      <MenuPopup ref={popupRef} align="start" className="max-w-72" {...composerFloatingLayerProps}>
        <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
          {descriptor.label}
        </div>
        <MenuRadioGroup
          aria-label={descriptor.label}
          value={value}
          onValueChange={(next: string) => {
            if (next !== value) traits.changeSelect(descriptor, next);
          }}
        >
          {choices.map((choice) => (
            <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{choice.label}</span>
                  {choice.description ? (
                    <span className="line-clamp-2 text-muted-foreground text-xs">
                      {choice.description}
                    </span>
                  ) : null}
                </span>
                {choice.isDefault ? (
                  <span className="text-muted-foreground/70 text-xs">
                    {gt({ context: "marks the default option" })`Default`}
                  </span>
                ) : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
