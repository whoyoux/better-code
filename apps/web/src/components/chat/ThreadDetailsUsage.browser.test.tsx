import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@better-code/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { ThreadDetailsUsage } from "./ThreadDetailsUsage";

it("leaves an account with only credit to the composer's spend chip", async () => {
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

  expect(screen.container.querySelector('[aria-label^="Credits:"]')).toBeNull();
  expect(screen.container.textContent).toBe("");
});
