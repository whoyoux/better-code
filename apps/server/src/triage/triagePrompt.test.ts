import { assert, it } from "@effect/vitest";

import {
  buildTriageContext,
  buildTriageLaunchPrompt,
  type TriageContextInput,
} from "./triagePrompt.ts";

it("launch prompt stays a single argv-safe line naming the prompt file", () => {
  // Windows .cmd shims cannot carry multiline argv.
  const launch = buildTriageLaunchPrompt(
    String.raw`C:\Users\a b\.bettercode\userdata\triage\x\prompt.md`,
  );
  assert.notInclude(launch, "\n");
  assert.include(launch, String.raw`C:\Users\a b\.bettercode\userdata\triage\x\prompt.md`);
  assert.isBelow(launch.length, 1_000);
});

it("context file labels the CLI version as the CLI's, not the user's build", () => {
  const context = buildTriageContext({
    ...contextInput,
    entry: { kind: "cli", cliVersion: "0.0.42", launchedAs: "npx better triage" },
    server: "running (pid 42, http://127.0.0.1:3773, version 0.0.43-nightly.20260923.2173)",
  });
  assert.notInclude(context, "Installed version");
  assert.notInclude(context, "Release tag");
  assert.include(context, "- Triage CLI version: 0.0.42 (");
  assert.include(context, "version 0.0.43-nightly.20260923.2173");
  assert.notInclude(context, "runs inside Better Code");
});

it("in-app context warns the agent off its own server and points at the clone in progress", () => {
  const context = buildTriageContext({
    ...contextInput,
    entry: { kind: "app", client: "Better Code Desktop version 0.1.1 on macos" },
    server: "running (pid 42, version 0.1.1); this session runs inside it",
    sourceClone: {
      _tag: "cloning",
      directory: "/home/u/.bettercode/source/abc123",
      ref: "v0.1.1",
      commit: "abc123",
      serverVersion: "0.1.1",
    },
  });
  assert.notInclude(context, "Triage CLI version");
  assert.include(context, "- Started from: Better Code Desktop version 0.1.1 on macos (");
  assert.include(context, "## This session runs inside Better Code");
  assert.include(context, "/home/u/.bettercode/source/abc123  (v0.1.1, commit abc123)");
  assert.include(context, "Wait for it instead of\ncloning again.");
});

const contextInput = {
  generatedAt: "2026-09-24T00:00:00.000Z",
  os: "linux x64 (7.2.0)",
  nodeVersion: "v26.8.2",
  paths: {
    stateDir: "/home/u/.bettercode/userdata",
    dbPath: "/home/u/.bettercode/userdata/state.sqlite",
    settingsPath: "/home/u/.bettercode/userdata/settings.json",
    logsDir: "/home/u/.bettercode/userdata/logs",
    desktopBackendLogGlob: "/home/u/.bettercode/userdata/logs/server-child*.log*",
    serverTracePath: "/home/u/.bettercode/userdata/logs/server.trace.ndjson",
    providerEventLogPath: "/home/u/.bettercode/userdata/logs/provider/events.log",
    terminalLogsDir: "/home/u/.bettercode/userdata/logs/terminals",
    providerStatusCacheDir: "/home/u/.bettercode/caches",
    secretsDir: "/home/u/.bettercode/userdata/secrets",
    sourceCacheDir: "/home/u/.bettercode/source",
  },
} satisfies Omit<TriageContextInput, "entry" | "server">;
