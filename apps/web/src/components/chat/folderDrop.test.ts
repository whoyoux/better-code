import { BearerConnectionTarget } from "@better-code/client-runtime/connection";
import { EnvironmentId } from "@better-code/contracts";
import { describe, expect, it } from "vite-plus/test";

import { folderDropTarget } from "./folderDrop";

const environmentId = EnvironmentId.make("saved-local");
const base = { environmentId, label: "server" };
const wslBackend = (connectionId: string) => ({
  target: new BearerConnectionTarget({ ...base, connectionId }),
});

describe("folderDropTarget", () => {
  it.each([
    [
      "the bundled primary",
      { primaryEnvironmentId: environmentId, primaryRunsInWsl: false, connection: null },
      "local",
    ],
    [
      "the bundled primary running in WSL",
      { primaryEnvironmentId: environmentId, primaryRunsInWsl: true, connection: null },
      { wslBackendId: "primary" },
    ],
    [
      "a desktop WSL backend",
      {
        primaryEnvironmentId: null,
        primaryRunsInWsl: false,
        connection: wslBackend("local:wsl:Ubuntu"),
      },
      { wslBackendId: "wsl:Ubuntu" },
    ],
    [
      "any other backend on this computer",
      { primaryEnvironmentId: null, primaryRunsInWsl: false, connection: null },
      "local",
    ],
  ] as const)("targets %s", (_name, input, expected) => {
    expect(folderDropTarget({ environmentId, ...input })).toEqual(expected);
  });
});
