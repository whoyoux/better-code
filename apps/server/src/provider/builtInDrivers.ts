import {
  makeAcpRegistryDriver,
  type AcpRegistryDriverEnv,
} from "@better-code/provider-acp-registry/server";
import {
  decorateKiloModelName,
  kiloAccountAuth,
  kiloUsageReader,
  KILO_REGISTRY_AGENT_ID,
  loadKiloModelDecorator,
  makeKiloQuestionRuntime,
  probeKiloAccount,
} from "@better-code/provider-kilo/server";
import { AntigravityDriver, type AntigravityDriverEnv } from "./Drivers/AntigravityDriver.ts";
import { ClaudeDriver, type ClaudeDriverEnv } from "./Drivers/ClaudeDriver.ts";
import { CodexDriver, type CodexDriverEnv } from "./Drivers/CodexDriver.ts";
import { CursorDriver, type CursorDriverEnv } from "@better-code/provider-cursor/server";
import { FxDriver, type FxDriverEnv } from "@better-code/provider-fx/server";
import { OpenCodeDriver, type OpenCodeDriverEnv } from "@better-code/provider-opencode/server";
import { MuseDriver, type MuseDriverEnv } from "@better-code/provider-muse/server";
import { PiDriver, type PiDriverEnv } from "@better-code/provider-pi/server";
import type {
  AnyProviderDriver,
  ProviderUsageReaderEnv,
} from "@better-code/provider-core/server/driver";
import { KiroDriver, type KiroDriverEnv } from "@better-code/provider-kiro/server";

export type BuiltInDriversEnv =
  | AcpRegistryDriverEnv
  | AntigravityDriverEnv
  | ClaudeDriverEnv
  | CodexDriverEnv
  | CursorDriverEnv
  | FxDriverEnv
  | KiroDriverEnv
  | OpenCodeDriverEnv
  | PiDriverEnv
  | MuseDriverEnv;

// Registry agents whose account a dedicated package manages through the agent's CLI.
const AcpRegistryDriver = makeAcpRegistryDriver({
  agentAccounts: new Map([
    [KILO_REGISTRY_AGENT_ID, { probe: probeKiloAccount, auth: kiloAccountAuth }],
  ]),
  agentRuntimes: new Map([[KILO_REGISTRY_AGENT_ID, makeKiloQuestionRuntime]]),
  agentModels: new Map([
    [KILO_REGISTRY_AGENT_ID, { load: loadKiloModelDecorator, fallback: decorateKiloModelName }],
  ]),
});

export const BUILT_IN_DRIVERS: ReadonlyArray<AnyProviderDriver<BuiltInDriversEnv>> = [
  CodexDriver,
  ClaudeDriver,
  CursorDriver,
  FxDriver,
  OpenCodeDriver,
  AntigravityDriver,
  KiroDriver,
  PiDriver,
  MuseDriver,
  AcpRegistryDriver,
];

export type BuiltInUsageReadersEnv =
  | ProviderUsageReaderEnv<typeof ClaudeDriver>
  | ProviderUsageReaderEnv<typeof CodexDriver>
  | ProviderUsageReaderEnv<typeof OpenCodeDriver>
  | ProviderUsageReaderEnv<typeof AntigravityDriver>
  | ProviderUsageReaderEnv<typeof CursorDriver>
  | ProviderUsageReaderEnv<typeof PiDriver>
  | ProviderUsageReaderEnv<typeof MuseDriver>;

/** Order matters: aggregation keeps the first duplicate record. */
export const BUILT_IN_USAGE_DRIVERS: ReadonlyArray<
  AnyProviderDriver<BuiltInDriversEnv, BuiltInUsageReadersEnv>
> = [
  ClaudeDriver,
  CodexDriver,
  PiDriver,
  OpenCodeDriver,
  MuseDriver,
  AntigravityDriver,
  CursorDriver,
  { ...AcpRegistryDriver, usage: kiloUsageReader },
];
