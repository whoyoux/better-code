import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { parseBetterProjectFile, BetterProjectFileFromJson } from "./betterProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(BetterProjectFileFromJson);

describe("BetterProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", "stopOnSettle": true, },
      ],
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev", stopOnSettle: true });
  });
});

describe("parseBetterProjectFile", () => {
  it("reads project defaults from JSONC with a URL in a block comment", () => {
    expect(
      parseBetterProjectFile(`{
        /* See https://raw.githubusercontent.com/whoyoux/better-code/main/schema/bettercode.json */
        "defaultThreadEnvMode": "worktree"
      }`),
    ).toEqual({ defaultThreadEnvMode: "worktree" });
  });
});
