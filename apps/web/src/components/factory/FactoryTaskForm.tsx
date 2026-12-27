import type {
  EnvironmentId,
  FactoryDifficulty,
  FactoryTask,
  FactoryTaskInput,
  FactoryView,
  ModelSelection,
} from "@better-code/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { parseCriteria } from "./factoryBoard.logic";
import { FACTORY_DIFFICULTY_LABELS } from "./factoryCopy";
import { FactoryModelField } from "./factoryModels";

export const FACTORY_DIFFICULTIES: ReadonlyArray<FactoryDifficulty> = ["easy", "medium", "hard"];

export type FactoryTaskValues = Pick<
  FactoryTaskInput,
  | "title"
  | "description"
  | "acceptanceCriteria"
  | "dependsOn"
  | "difficulty"
  | "needsHumanReview"
  | "cardModel"
>;

/** Adds a task to a stage, or edits one that has not started. */
export function FactoryTaskForm({
  view,
  environmentId,
  stageNumber,
  task,
  onSubmit,
  onCancel,
}: {
  readonly view: FactoryView;
  readonly environmentId: EnvironmentId;
  readonly stageNumber: number;
  readonly task: FactoryTask | null;
  /** Only what the user changed, so an edit the orchestrator makes meanwhile is kept. */
  readonly onSubmit: (values: Partial<FactoryTaskValues>) => Promise<boolean>;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const id = useId();
  const [base] = useState(task);
  const [title, setTitle] = useState(base?.title ?? "");
  const [description, setDescription] = useState(base?.description ?? "");
  const [criteria, setCriteria] = useState(base?.acceptanceCriteria.join("\n") ?? "");
  const [dependsOn, setDependsOn] = useState<ReadonlyArray<number>>(base?.dependsOn ?? []);
  const [difficulty, setDifficulty] = useState<FactoryDifficulty>(base?.difficulty ?? "medium");
  const [needsHumanReview, setNeedsHumanReview] = useState(base?.needsHumanReview ?? false);
  const [cardModel, setCardModel] = useState<ModelSelection | null>(base?.cardModel ?? null);
  const [saving, setSaving] = useState(false);
  const acceptanceCriteria = parseCriteria(criteria);
  const possible = view.tasks.filter(
    (candidate) =>
      !candidate.cancelled &&
      candidate.stageNumber <= stageNumber &&
      candidate.number !== base?.number,
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const values: FactoryTaskValues = {
      title: title.trim(),
      description: description.trim(),
      acceptanceCriteria,
      dependsOn,
      difficulty,
      needsHumanReview,
      cardModel,
    };
    const changed =
      base === null
        ? values
        : (Object.fromEntries(
            Object.entries(values).filter(
              ([key, value]) =>
                JSON.stringify(value) !== JSON.stringify(base[key as keyof FactoryTaskValues]),
            ),
          ) as Partial<FactoryTaskValues>);
    if (Object.keys(changed).length === 0) return onCancel();
    setSaving(true);
    const saved = await onSubmit(changed);
    setSaving(false);
    if (saved) onCancel();
  };
  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-title`}>
          <T context="title of a task">Title</T>
        </Label>
        <Input
          id={`${id}-title`}
          value={title}
          autoFocus
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-description`}>
          <T>What to do</T>
        </Label>
        <Textarea
          id={`${id}-description`}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-criteria`}>
          <T>Acceptance criteria, one per line</T>
        </Label>
        <Textarea
          id={`${id}-criteria`}
          value={criteria}
          placeholder={gt`What the tester checks`}
          onChange={(event) => setCriteria(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label>
          <T>Difficulty</T>
        </Label>
        <ToggleGroup
          aria-label={gt`Difficulty`}
          value={[difficulty]}
          onValueChange={([next]) => {
            if (next !== undefined) setDifficulty(next as FactoryDifficulty);
          }}
        >
          {FACTORY_DIFFICULTIES.map((option) => (
            <ToggleGroupItem key={option} value={option}>
              {messages(FACTORY_DIFFICULTY_LABELS[option])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="space-y-1.5">
        <Label>
          <T context="AI model">Model</T>
        </Label>
        <FactoryModelField
          environmentId={environmentId}
          projectId={view.factory.projectId}
          value={cardModel}
          label={gt`Model for this task`}
          emptyLabel={gt`By difficulty`}
          onChange={setCardModel}
        />
      </div>
      {possible.length === 0 ? null : (
        <div className="flex flex-col items-start gap-1.5">
          <Label>
            <T>Starts after</T>
          </Label>
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" />}>
              {dependsOn.length === 0 ? (
                <T>No other task</T>
              ) : (
                dependsOn.map((number) => `#${number}`).join(", ")
              )}
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              {possible.map((candidate) => (
                <MenuCheckboxItem
                  key={candidate.number}
                  checked={dependsOn.includes(candidate.number)}
                  closeOnClick={false}
                  onCheckedChange={(checked) =>
                    setDependsOn((current) =>
                      checked
                        ? [...current, candidate.number].toSorted((a, b) => a - b)
                        : current.filter((number) => number !== candidate.number),
                    )
                  }
                >
                  #{candidate.number} {candidate.title}
                </MenuCheckboxItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${id}-human`}>
          <T>Ask me before it counts as done</T>
        </Label>
        <Switch
          id={`${id}-human`}
          checked={needsHumanReview}
          onCheckedChange={(checked) => setNeedsHumanReview(Boolean(checked))}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={saving || title.trim() === "" || acceptanceCriteria.length === 0}
        >
          {base === null ? <T>Add the task</T> : <T>Save</T>}
        </Button>
      </div>
    </form>
  );
}
