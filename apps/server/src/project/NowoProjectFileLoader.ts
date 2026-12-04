import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { NOWO_PROJECT_FILE_NAME, type NowoProjectFile } from "@nowo-code-xd/contracts";
import { NowoProjectFileFromJson } from "@nowo-code-xd/shared/nowoProjectFile";

const decodeNowoProjectFileJson = Schema.decodeEffect(NowoProjectFileFromJson);

export class NowoProjectFileLoadError extends Schema.TaggedError<NowoProjectFileLoadError>()(
  "NowoProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${NOWO_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class NowoProjectFileLoader extends Context.Service<
  NowoProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<NowoProjectFile>>;
  }
>()("nowo/project/NowoProjectFileLoader") {}

const logNowoProjectFileLoadError = (error: NowoProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: NowoProjectFileLoader["Service"]["load"] = Effect.fn("NowoProjectFileLoader.load")(
    function* (workspaceRoot) {
      const filePath = path.join(workspaceRoot, NOWO_PROJECT_FILE_NAME);
      const raw = yield* fileSystem.readFileString(filePath).pipe(
        Effect.asSome,
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound"
              ? Effect.succeed(Option.none<string>())
              : logNowoProjectFileLoadError(
                  new NowoProjectFileLoadError({
                    operation: "read",
                    workspaceRoot,
                    filePath,
                    cause: error,
                  }),
                ).pipe(Effect.as(Option.none<string>())),
        }),
      );
      if (Option.isNone(raw)) {
        return Option.none<NowoProjectFile>();
      }
      return yield* decodeNowoProjectFileJson(raw.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logNowoProjectFileLoadError(
              new NowoProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<NowoProjectFile>())),
        }),
      );
    },
  );

  return NowoProjectFileLoader.of({ load });
});

export const layer = Layer.effect(NowoProjectFileLoader, make);
