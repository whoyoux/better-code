import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { NowoProjectFile, NOWO_PROJECT_FILE_SCHEMA_URL } from "@nowo-code-xd/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const NowoProjectFileFromJson = fromLenientJson(NowoProjectFile);

const decodeNowoProjectFile = Schema.decodeExit(NowoProjectFileFromJson);

export function parseNowoProjectFile(contents: string): NowoProjectFile | null {
  const decoded = decodeNowoProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildNowoProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(NowoProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: NOWO_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
