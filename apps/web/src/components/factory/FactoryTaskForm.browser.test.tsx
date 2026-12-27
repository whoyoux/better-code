import {
  EnvironmentId,
  type FactoryTask,
  type FactoryView,
  ProjectId,
} from "@better-code/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { FactoryTaskForm } from "./FactoryTaskForm";

const task: FactoryTask = {
  number: 2,
  stageNumber: 1,
  position: 0,
  title: "Request form",
  description: "In the shop",
  acceptanceCriteria: ["Works with the keyboard"],
  dependsOn: [],
  difficulty: "medium",
  cardModel: null,
  orchestratorPick: null,
  retryModel: null,
  retryNote: null,
  needsHumanReview: false,
  column: "todo",
  attention: null,
  cancelled: false,
};
const view = {
  factory: { projectId: ProjectId.make("project") },
  tasks: [task],
} as unknown as FactoryView;
const form = (shown: FactoryTask, onSubmit: () => Promise<boolean>, onCancel = () => {}) => (
  <FactoryTaskForm
    view={view}
    environmentId={EnvironmentId.make("local")}
    stageNumber={1}
    task={shown}
    onSubmit={onSubmit}
    onCancel={onCancel}
  />
);

it("sends only what the user changed, also when the task changes meanwhile", async () => {
  const onSubmit = vi.fn(async () => true);
  const onCancel = vi.fn();
  await using screen = await render(form(task, onSubmit, onCancel));

  await screen.getByLabelText("Title").fill("Reset form");
  await screen.rerender(form({ ...task, description: "By the orchestrator" }, onSubmit, onCancel));
  await screen.getByRole("button", { name: "Save" }).click();

  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ title: "Reset form" });
  await vi.waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
});

it("stays open with the text when the server refuses", async () => {
  const onCancel = vi.fn();
  await using screen = await render(form(task, async () => false, onCancel));

  await screen.getByLabelText("Title").fill("Reset form");
  await screen.getByRole("button", { name: "Save" }).click();

  await expect.element(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  await expect.element(screen.getByLabelText("Title")).toHaveValue("Reset form");
  expect(onCancel).not.toHaveBeenCalled();
});
