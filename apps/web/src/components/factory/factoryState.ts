import type {
  FactoryCommand,
  FactoryEvent,
  FactoryId,
  FactorySummary,
  FactoryView,
} from "@better-code/contracts";
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
} from "@better-code/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@better-code/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { stackedThreadToast } from "../ui/toastHelpers";
import { factoryErrorText } from "./factoryCopy";

/** The connected environments whose server has the factory turned on in Labs. */
export const factoryEnvironmentIdsAtom = Atom.make((get): ReadonlyArray<EnvironmentId> => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter(
    (id) => configs.get(id)?.settings.factoryEnabled === true,
  );
}).pipe(Atom.withLabel("web-factory-environments"));

export function useFactoryEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(factoryEnvironmentIdsAtom);
}

const NO_FACTORIES: ReadonlyArray<FactorySummary> = [];

/** Empty where the factory is off, so nothing subscribes there. */
const factoriesAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    get(factoryEnvironmentIdsAtom).includes(environmentId)
      ? Option.getOrElse(
          AsyncResult.value(get(serverEnvironment.factoriesLive({ environmentId, input: {} }))),
          () => NO_FACTORIES,
        )
      : NO_FACTORIES,
  ).pipe(Atom.withLabel(`web-factories:${environmentId}`)),
);

const NO_FACTORIES_ATOM = Atom.make(NO_FACTORIES).pipe(Atom.withLabel("web-factories:none"));

/** The factory a thread orchestrates, if any. */
export function useThreadFactory(threadRef: ScopedThreadRef | null): FactorySummary | null {
  return useAtomValue(
    threadRef === null ? NO_FACTORIES_ATOM : factoriesAtom(threadRef.environmentId),
    (factories) =>
      factories.find((factory) => factory.orchestratorThreadId === threadRef?.threadId) ?? null,
  );
}

/** Whether the thread's latest turn answers the factory, not something the user wrote. */
export function isFactoryWakeTurn(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  thread: Pick<
    OrchestrationV2ThreadShell,
    "id" | "latestUserAuthoredMessageAt" | "latestUserMessageAt"
  >,
): boolean {
  const factory = registry
    .get(factoriesAtom(environmentId))
    .find(({ orchestratorThreadId }) => orchestratorThreadId === thread.id);
  if (factory === undefined || factory.status === "planning") return false;
  const { latestUserAuthoredMessageAt: written, latestUserMessageAt: latest } = thread;
  return latest !== null && (written == null || DateTime.isLessThan(written, latest));
}

export interface ListedFactory extends FactorySummary {
  readonly environmentId: EnvironmentId;
}

const allFactoriesAtom = Atom.make((get) => {
  const ids = get(factoryEnvironmentIdsAtom);
  return {
    loading: ids.some(
      (environmentId) =>
        get(serverEnvironment.factoriesLive({ environmentId, input: {} }))._tag === "Initial",
    ),
    factories: ids
      .flatMap((environmentId) =>
        get(factoriesAtom(environmentId)).map((factory): ListedFactory => ({
          ...factory,
          environmentId,
        })),
      )
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}).pipe(Atom.withLabel("web-factories:all"));

export function useAllFactories() {
  return useAtomValue(allFactoriesAtom);
}

export function useFactoryView(
  environmentId: EnvironmentId,
  factoryId: FactoryId,
): { readonly data: FactoryView | null; readonly error: string | null } {
  const messages = useMessages();
  return useEnvironmentQuery(
    serverEnvironment.factoryLive({ environmentId, input: { factoryId } }),
    messages,
  );
}

/** Oldest first. */
export function useFactoryTimeline(
  environmentId: EnvironmentId,
  factoryId: FactoryId,
): { readonly data: ReadonlyArray<FactoryEvent> | null; readonly error: string | null } {
  const messages = useMessages();
  return useEnvironmentQuery(
    serverEnvironment.factoryTimelineLive({ environmentId, input: { factoryId } }),
    messages,
  );
}

export type SendFactoryCommand = (command: FactoryCommand) => Promise<boolean>;

/** Sends a command and tells whether it worked; a refusal is shown to the user. */
export function useFactoryCommand(
  environmentId: EnvironmentId,
  factoryId: FactoryId,
): { readonly canCommand: boolean; readonly send: SendFactoryCommand } {
  const gt = useGT();
  const messages = useMessages();
  const canCommand = useAtomValue(serverEnvironment.factoryCommand.permissionAtom(environmentId));
  const run = useAtomCommand(serverEnvironment.factoryCommand, {
    label: "factory command",
    reportFailure: false,
  });
  return {
    canCommand,
    send: async (command) => {
      const result = await run({ environmentId, input: { factoryId, command } });
      if (result._tag === "Success") return true;
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`The factory did not accept this`,
            description: factoryErrorText(squashAtomCommandFailure(result), messages),
          }),
        );
      }
      return false;
    },
  };
}

export function readFactoryEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return appAtomRegistry.get(factoryEnvironmentIdsAtom);
}
