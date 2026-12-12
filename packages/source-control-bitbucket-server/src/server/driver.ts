import {
  defineSourceControlDriver,
  withOwnServices,
} from "@better-code/source-control-core/server/driver";
import * as Effect from "effect/Effect";

import { definition } from "../shared/definition.ts";

import * as BitbucketServerApi from "./BitbucketServerApi.ts";
import * as BitbucketServerPullRequestProvider from "./BitbucketServerPullRequestProvider.ts";
import * as BitbucketServerSourceControlProvider from "./BitbucketServerSourceControlProvider.ts";

const makeInstance = Effect.all({
  sourceControl: BitbucketServerSourceControlProvider.make,
  discovery: BitbucketServerSourceControlProvider.makeDiscovery,
  pullRequests: BitbucketServerPullRequestProvider.make,
});

export const driver = defineSourceControlDriver({
  kind: definition.kind,
  definition,
  make: withOwnServices(makeInstance, BitbucketServerApi.layer),
});
