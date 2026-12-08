import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@better-code/contracts";
import { Atom } from "effect/reactivity";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

const refreshes = vi.hoisted(() => [] as unknown[]);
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
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => async (request: unknown) => {
    refreshes.push(request);
  }) as never,
}));

import { render } from "../../../test/render";
import { ThreadDetailsContext, ThreadDetailsUsage } from "./ThreadDetailsUsage";

it("shows what the chat cost without a context report", async () => {
  await using screen = await render(
    <ThreadDetailsContext usage={null} cost={[{ amount: 0.0123, currency: "USD" }]} />,
  );

  const row = screen.container.querySelector('[aria-label^="Cost:"]');
  expect(row?.getAttribute("aria-label")).toBe("Cost: $0.0123");
  expect(screen.container.querySelector('[aria-label^="Context:"]')).toBeNull();
});

it("shows the credit an agent's account has left when it reports no windows", async () => {
  const instanceId = ProviderInstanceId.make("acpRegistry_kilo");
  const kilo: ServerProvider = {
    instanceId,
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: "Kilo Code",
    enabled: true,
    installed: true,
    version: "7.8.32",
    status: "ready",
    auth: { status: "authenticated", email: "dev@example.com", label: "Acme" },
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
  await using screen = await render(
    <ThreadDetailsUsage
      environmentId={EnvironmentId.make("environment")}
      providerInstanceId={instanceId}
      model={null}
      providers={[kilo]}
      sources={[]}
    />,
  );

  const row = screen.container.querySelector('[aria-label^="Credits:"]');
  expect(row?.getAttribute("aria-label")).toBe("Credits: $1,234.50");
  expect(screen.container.textContent).not.toContain("Unavailable");

  await page.getByRole("button", { name: "Refresh credits" }).click();
  expect(refreshes).toEqual([
    { environmentId: "environment", input: { instanceId, limitsOnly: true } },
  ]);
});
