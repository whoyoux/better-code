import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@better-code/contracts";
import { Atom } from "effect/reactivity";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      refreshProviders: { permissionAtom: () => Atom.make(true) } as never,
    },
  };
});
const refreshes = vi.hoisted(() => [] as unknown[]);
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => async (request: unknown) => {
    refreshes.push(request);
  }) as never,
}));

import { render } from "../../../test/render";
import { ComposerSpendChip } from "./ComposerSpendChip";

const environmentId = EnvironmentId.make("environment");
const instanceId = ProviderInstanceId.make("acpRegistry_kilo");
const kilo: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("acpRegistry"),
  displayName: "Kilo Code",
  enabled: true,
  installed: true,
  version: "7.8.32",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-05T08:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: "2026-12-05T08:00:00.000Z",
    windows: [],
    balance: { amount: 1234.5, currency: "USD", label: "Acme" },
  },
};

it("shows the chat's cost beside the credit left and opens both with a refresh", async () => {
  await using _screen = await render(
    <ComposerSpendChip
      environmentId={environmentId}
      providerInstanceId={instanceId}
      model={null}
      providers={[kilo]}
      sources={[]}
      cost={[{ amount: 0.5, currency: "USD" }]}
    />,
  );

  const chip = page.getByRole("button", {
    name: "Cost of this chat: $0.50. Credits left: $1,234.50",
  });
  await expect.element(chip).toHaveTextContent("$0.50·$1,234.50 left");
  await chip.click();
  await expect.element(page.getByText("Credits left · Acme")).toBeVisible();
  await page.getByRole("button", { name: "Refresh credits" }).click();
  expect(refreshes).toEqual([
    { environmentId: "environment", input: { instanceId, limitsOnly: true } },
  ]);
});

it("identifies a team balance before the first cost arrives", async () => {
  await using _screen = await render(
    <ComposerSpendChip
      environmentId={environmentId}
      providerInstanceId={instanceId}
      model={null}
      providers={[kilo]}
      sources={[]}
      cost={[]}
    />,
  );
  const chip = page.getByRole("button", { name: "Credits left: $1,234.50" });
  await expect.element(chip).toHaveTextContent("$1,234.50 left");
  await chip.click();
  await expect.element(page.getByText("Credits left · Acme")).toBeVisible();
});

it("renders nothing when usage reports zero cost and there is no credit balance", async () => {
  await using screen = await render(
    <ComposerSpendChip
      environmentId={environmentId}
      providerInstanceId={null}
      model={null}
      providers={[]}
      sources={[]}
      cost={[{ amount: 0, currency: "USD" }]}
    />,
  );

  expect(screen.container.querySelector("[data-composer-spend-chip]")).toBeNull();
});
