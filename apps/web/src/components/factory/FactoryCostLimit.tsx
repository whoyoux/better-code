import {
  type FactoryCost,
  factoryCost,
  type FactoryView,
  isFactoryCostLimitReached,
} from "@better-code/contracts";
import { formatModelSlugName } from "@better-code/shared/model";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { commitNumberFieldOnEnter } from "../settings/commitNumberFieldOnEnter";
import { Button } from "../ui/button";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../ui/number-field";
import { suggestedCostLimit } from "./factoryReport.logic";
import type { SendFactoryCommand } from "./factoryState";

const DOLLARS = { style: "currency", currency: "USD", maximumFractionDigits: 2 } as const;

const dollarsSpent = (cost: FactoryCost) =>
  cost.amounts.find(({ currency }) => currency === "USD")?.amount ?? 0;

/** The most the factory may cost, or nothing for no limit. */
export function FactoryCostLimitField({
  view,
  canCommand,
  send,
}: {
  readonly view: FactoryView;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
}) {
  const gt = useGT();
  const { costLimitUsd } = view.factory;
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">
        <T context="the most money a factory may cost">Cost limit</T>
      </span>
      <div className="w-24">
        <NumberField
          value={costLimitUsd}
          min={0}
          size="sm"
          format={DOLLARS}
          disabled={!canCommand}
          onValueCommitted={(value) => {
            const next = value === null || value <= 0 ? null : value;
            if (next === costLimitUsd) return;
            void send({ type: "settings.update", patch: { costLimitUsd: next } });
          }}
        >
          <NumberFieldGroup>
            <NumberFieldInput
              aria-label={gt`Cost limit in US dollars`}
              placeholder={gt({ context: "no cost limit is set" })`None`}
              onKeyDown={commitNumberFieldOnEnter}
            />
          </NumberFieldGroup>
        </NumberField>
      </div>
    </div>
  );
}

/** What a limit does not see, so it is not taken for a promise. */
export function FactoryCostLimitNote({ view }: { readonly view: FactoryView }) {
  if (view.factory.costLimitUsd === null || view.unpricedModels.length === 0) return null;
  return (
    <p className="text-xs text-warning-foreground">
      <T>
        The limit does not count{" "}
        <Var>{view.unpricedModels.map(formatModelSlugName).join(", ")}</Var>: no price is known.
      </T>{" "}
      <Link className="underline underline-offset-2" to="/usage">
        <T>Set a price</T>
      </Link>
    </p>
  );
}

/** Raises a limit that was reached. Any amount that is still too low is not accepted. */
export function RaiseFactoryCostLimit({
  view,
  canCommand,
  send,
}: {
  readonly view: FactoryView;
  readonly canCommand: boolean;
  readonly send: SendFactoryCommand;
}) {
  const gt = useGT();
  const cost = factoryCost(view.usage);
  const [limit, setLimit] = useState<number | null>(() =>
    suggestedCostLimit(view.factory.costLimitUsd ?? 0, dollarsSpent(cost)),
  );
  const enough = limit !== null && limit > 0 && !isFactoryCostLimitReached(limit, cost);
  return (
    <div className="flex shrink-0 items-center gap-2">
      <div className="w-24">
        <NumberField
          value={limit}
          min={0}
          size="sm"
          format={DOLLARS}
          disabled={!canCommand}
          onValueChange={setLimit}
        >
          <NumberFieldGroup>
            <NumberFieldInput aria-label={gt`New cost limit in US dollars`} />
          </NumberFieldGroup>
        </NumberField>
      </div>
      <Button
        size="xs"
        disabled={!canCommand || !enough}
        onClick={() => void send({ type: "settings.update", patch: { costLimitUsd: limit } })}
      >
        <T context="allow a factory to cost more">Raise the limit</T>
      </Button>
    </div>
  );
}
