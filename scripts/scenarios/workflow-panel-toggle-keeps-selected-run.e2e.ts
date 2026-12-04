import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Exit, Path, Schema, Scope } from "effect";

import { BETTER_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./better.ts";

const encodeInput = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
test("Showing the panel keeps its run", WEB, async ({ better, app, browser, screen }) => {
  await better.project("demo");
  const scope = await runPromise(Scope.make());
  await using _fixture = { [Symbol.asyncDispose]: () => runPromise(Scope.close(scope, Exit.void)) };
  await runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = path.join(BETTER_HOME, "workflows");
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* Effect.addFinalizer(() =>
        fs.remove(path.join(directory, "monthly-report.ts"), { force: true }).pipe(Effect.orDie),
      );
      yield* fs.writeFileString(
        path.join(directory, "monthly-report.ts"),
        `export default Better.workflow("monthly-report", { version: 1, payload: Schema.Struct({ title: Schema.String }) },
          Effect.fn(function* ({ title }) { yield* Better.title(title); }));`,
      );
      const client = yield* rpcClient(BETTER_HOME, app.baseUrl ?? "");
      const { workflowsEnabled } = yield* client["server.getSettings"]({});
      const restore = client["server.updateSettings"]({ patch: { workflowsEnabled } });
      yield* Effect.addFinalizer(() => Effect.orDie(restore));
      yield* client["server.updateSettings"]({ patch: { workflowsEnabled: true } });
      for (const [key, title] of [
        ["june", "June report"],
        ["july", "July report"],
      ] as const) {
        yield* makeState(BETTER_HOME).cli([
          "workflow",
          "start",
          "monthly-report",
          "--key",
          key,
          "--input",
          yield* encodeInput({ title }),
        ]);
      }
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );

  await better.open("/workflows");
  await screen.getByRole("heading", "July report", { exact: true }).waitFor();
  await screen
    .getByRole("navigation", "Workflow runs")
    .getByRole("button", /June report/)
    .tap();
  const selected = screen.getByRole("heading", "June report", { exact: true });
  await selected.waitFor();
  const toggle = screen.getByRole("button", "Toggle right panel");
  await toggle.tap();
  await selected.waitFor({ state: "hidden" });
  await browser.waitForURL(/\/workflows\?env=[^&]+$/);
  await toggle.tap();
  await screen.getByRole("article").waitFor();
  await app.screenshot("reopened-run");

  await expect(selected).toBeVisible();
});
