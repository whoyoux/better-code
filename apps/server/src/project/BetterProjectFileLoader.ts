import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { BETTER_PROJECT_FILE_NAME, type BetterProjectFile } from "@better-code/contracts";
import { BetterProjectFileFromJson } from "@better-code/shared/betterProjectFile";

const decodeBetterProjectFileJson = Schema.decodeEffect(BetterProjectFileFromJson);

export class BetterProjectFileLoadError extends Schema.TaggedError<BetterProjectFileLoadError>()(
  "BetterProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${BETTER_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class BetterProjectFileLoader extends Context.Service<
  BetterProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<BetterProjectFile>>;
  }
>()("better-code/project/BetterProjectFileLoader") {}

const logBetterProjectFileLoadError = (error: BetterProjectFileLoadError) =>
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

  const load: BetterProjectFileLoader["Service"]["load"] = Effect.fn(
    "BetterProjectFileLoader.load",
  )(function* (workspaceRoot) {
    const filePath = path.join(workspaceRoot, BETTER_PROJECT_FILE_NAME);
    const raw = yield* fileSystem.readFileString(filePath).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(Option.none<string>())
            : logBetterProjectFileLoadError(
                new BetterProjectFileLoadError({
                  operation: "read",
                  workspaceRoot,
                  filePath,
                  cause: error,
                }),
              ).pipe(Effect.as(Option.none<string>())),
      }),
    );
    if (Option.isNone(raw)) {
      return Option.none<BetterProjectFile>();
    }
    return yield* decodeBetterProjectFileJson(raw.value).pipe(
      Effect.asSome,
      Effect.catchTags({
        SchemaError: (error) =>
          logBetterProjectFileLoadError(
            new BetterProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath,
              cause: error,
            }),
          ).pipe(Effect.as(Option.none<BetterProjectFile>())),
      }),
    );
  });

  return BetterProjectFileLoader.of({ load });
});

export const layer = Layer.effect(BetterProjectFileLoader, make);
