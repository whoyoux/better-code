import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { BetterProjectFile } from "@better-code/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const BetterProjectFileFromJson = fromLenientJson(BetterProjectFile);

const decodeBetterProjectFile = Schema.decodeExit(BetterProjectFileFromJson);

export function parseBetterProjectFile(contents: string): BetterProjectFile | null {
  const decoded = decodeBetterProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}
