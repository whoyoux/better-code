import type { ProviderModelDetails, ServerProviderModel } from "@better-code/contracts";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const TokenLimit = Schema.Int.check(Schema.isGreaterThan(0));
const OptionalLimit = Schema.optional(Schema.NullOr(TokenLimit));
const GatewayModel = Schema.Struct({
  id: Schema.String,
  context_length: OptionalLimit,
  max_completion_tokens: OptionalLimit,
  top_provider: Schema.optional(
    Schema.NullOr(Schema.Struct({ max_completion_tokens: OptionalLimit })),
  ),
  pricing: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        prompt: Schema.optional(Schema.String),
        completion: Schema.optional(Schema.String),
      }),
    ),
  ),
});
const decodeModel = Schema.decodeUnknownOption(GatewayModel);
const GatewayCatalog = Schema.Struct({ data: Schema.Array(Schema.Unknown) });

function pricePerMillion(price: string | undefined) {
  if (!price?.trim()) return undefined;
  const amount = Number(price) * 1_000_000;
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
}

export function kiloModelDecorator(rows: ReadonlyArray<unknown>) {
  const catalog = new Map<string, ProviderModelDetails>();
  for (const row of rows) {
    const model = Option.getOrUndefined(decodeModel(row));
    if (!model) continue;
    const contextTokens = model.context_length ?? undefined;
    const maxOutputTokens =
      model.top_provider?.max_completion_tokens ?? model.max_completion_tokens ?? undefined;
    const inputUsdPerMillion = pricePerMillion(model.pricing?.prompt);
    const outputUsdPerMillion = pricePerMillion(model.pricing?.completion);
    const details = {
      ...(contextTokens === undefined ? {} : { contextTokens }),
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      ...(inputUsdPerMillion === undefined ? {} : { inputUsdPerMillion }),
      ...(outputUsdPerMillion === undefined ? {} : { outputUsdPerMillion }),
    };
    if (Object.keys(details).length > 0) catalog.set(model.id, details);
  }

  return (model: ServerProviderModel): ServerProviderModel => {
    if (model.isCustom || !model.slug.startsWith("kilo/")) return model;
    const id = model.slug.slice("kilo/".length);
    // Older ACP clients can get a model ID with its reasoning variant appended.
    const details = catalog.get(id) ?? catalog.get(id.slice(0, id.lastIndexOf("/")));
    const name = model.name.replace(/^Kilo Gateway\s*\/\s*/i, "").trim() || model.name;
    return { ...model, name, ...(details ? { details } : {}) };
  };
}

export const loadKiloModelDecorator = HttpClient.get(
  "https://ai-gateway.kilo.ai/api/v1/models",
).pipe(
  Effect.flatMap(HttpClientResponse.filterStatusOk),
  Effect.flatMap(HttpClientResponse.schemaBodyJson(GatewayCatalog)),
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
  Effect.timeoutOption("3 seconds"),
  Effect.map((catalog) => Option.map(catalog, ({ data }) => kiloModelDecorator(data))),
  Effect.orElseSucceed(() => Option.none()),
);

export const decorateKiloModelName = kiloModelDecorator([]);
