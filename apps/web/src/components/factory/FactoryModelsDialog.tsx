import type {
  EnvironmentId,
  Factory,
  FactoryModelProfile,
  FactoryModelRules,
  FactoryTask,
  ModelSelection,
} from "@better-code/contracts";
import { T, useGT, useMessages } from "gt-react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { FACTORY_DIFFICULTY_LABELS } from "./factoryCopy";
import { FactoryModelField } from "./factoryModels";
import type { SendFactoryCommand } from "./factoryState";

const RULES = ["easy", "medium", "hard", "tester", "reviewer"] as const;

/** Which model does what. A role without a rule is left to the orchestrator. */
export function FactoryModelsDialog({
  open,
  onOpenChange,
  environmentId,
  factory,
  tasks,
  disabled,
  send,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly factory: Factory;
  readonly tasks: ReadonlyArray<FactoryTask>;
  readonly disabled: boolean;
  readonly send: SendFactoryCommand;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { modelRules } = factory;
  const setRule = (role: (typeof RULES)[number], selection: ModelSelection | null) => {
    const { [role]: _replaced, ...rest } = modelRules;
    const next: FactoryModelRules = selection === null ? rest : { ...rest, [role]: selection };
    void send({ type: "settings.update", patch: { modelRules: next } });
  };
  const roleLabel = (role: (typeof RULES)[number]) =>
    role === "tester"
      ? gt({ context: "role of an agent" })`Tester`
      : role === "reviewer"
        ? gt({ context: "role of an agent" })`Reviewer`
        : messages(FACTORY_DIFFICULTY_LABELS[role]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T context="title of the window that sets which AI models a factory uses">Models</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose a model for each difficulty, or tell the orchestrator in the chat. A model set
              on a card wins over these rules.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="space-y-3">
            {RULES.map((role) => {
              const picked = role === "tester" || role === "reviewer" ? null : role;
              return (
                <li key={role} className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <span className="w-28 shrink-0 text-sm font-medium">
                    {roleLabel(role)}
                    {picked === null ? null : (
                      <span className="ms-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                        {
                          tasks.filter(
                            ({ cancelled, difficulty }) => !cancelled && difficulty === picked,
                          ).length
                        }
                      </span>
                    )}
                  </span>
                  <FactoryModelField
                    environmentId={environmentId}
                    projectId={factory.projectId}
                    value={modelRules[role] ?? null}
                    label={gt`Model for: ${{ role: roleLabel(role) }}`}
                    emptyLabel={gt`Orchestrator picks`}
                    disabled={disabled}
                    onChange={(selection) => setRule(role, selection)}
                  />
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-3 border-t pt-4">
            <span className="text-sm text-muted-foreground">
              <T>When the orchestrator picks</T>
            </span>
            <ToggleGroup
              aria-label={gt`How the orchestrator picks models`}
              value={[factory.modelProfile]}
              onValueChange={([next]) => {
                if (next !== undefined && next !== factory.modelProfile) {
                  void send({
                    type: "settings.update",
                    patch: { modelProfile: next as FactoryModelProfile },
                  });
                }
              }}
            >
              <ToggleGroupItem value="economical" disabled={disabled}>
                <T context="how AI models are picked: cheap ones first">Economical</T>
              </ToggleGroupItem>
              <ToggleGroupItem value="balanced" disabled={disabled}>
                <T context="how AI models are picked">Balanced</T>
              </ToggleGroupItem>
              <ToggleGroupItem value="best" disabled={disabled}>
                <T context="how AI models are picked: strongest ones first">Best</T>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={disabled || Object.keys(modelRules).length === 0}
            onClick={() => void send({ type: "settings.update", patch: { modelRules: {} } })}
          >
            <T>Clear all rules</T>
          </Button>
          <Button onClick={() => onOpenChange(false)}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
