import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { BetterProjectFile, BETTER_PROJECT_FILE_SCHEMA_URL } from "@better-code/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const BetterProjectFileFromJson = fromLenientJson(BetterProjectFile);

const decodeBetterProjectFile = Schema.decodeExit(BetterProjectFileFromJson);

export function parseBetterProjectFile(contents: string): BetterProjectFile | null {
  const decoded = decodeBetterProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildBetterProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(BetterProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: BETTER_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
