import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { parseNowoProjectFile, NowoProjectFileFromJson } from "./nowoProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(NowoProjectFileFromJson);

describe("NowoProjectFileFromJson", () => {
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

describe("parseNowoProjectFile", () => {
  it("reads project defaults from JSONC with a URL in a block comment", () => {
    expect(
      parseNowoProjectFile(`{
        /* See https://raw.githubusercontent.com/whoyoux/nowo-code-xd/main/schema/nowocodexd.json */
        "defaultThreadEnvMode": "worktree"
      }`),
    ).toEqual({ defaultThreadEnvMode: "worktree" });
  });
});
