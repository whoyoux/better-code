import type { FactoryCost, FactoryTask, FactoryThreadUsage } from "@better-code/contracts";
import { factoryCost } from "@better-code/contracts";
import { formatModelSlugName } from "@better-code/shared/model";
import { formatCurrencyAmount, formatTokens } from "@better-code/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { costByModel, costByTask, costSize, usageGaps } from "./factoryBoard.logic";
import { FACTORY_ROLE_LABELS } from "./factoryCopy";

/** Says how sure an amount is: `≈` when a price list was used, "at least" when something is missing. */
export function useFactoryCostText(): (cost: FactoryCost) => string {
  const gt = useGT();
  const locale = useLocale();
  return ({ amounts, approximate, atLeast }) => {
    if (amounts.length === 0) {
      return atLeast
        ? gt`Cost unknown`
        : formatCurrencyAmount({ amount: 0, currency: "USD" }, locale);
    }
    const sum = amounts.map((amount) => formatCurrencyAmount(amount, locale)).join(" + ");
    const shown = approximate ? `≈ ${sum}` : sum;
    return atLeast ? gt`at least ${{ cost: shown }}` : shown;
  };
}

/** The factory's whole cost, which opens where it went. */
export function FactoryCostButton({
  usage,
  tasks,
  limitUsd,
}: {
  readonly usage: ReadonlyArray<FactoryThreadUsage>;
  readonly tasks: ReadonlyArray<FactoryTask>;
  readonly limitUsd: number | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const costText = useFactoryCostText();
  const [open, setOpen] = useState(false);
  const total = factoryCost(usage);
  const spent = costText(total);
  // An unknown cost says nothing about the limit.
  const limit =
    limitUsd === null || (total.amounts.length === 0 && total.atLeast)
      ? null
      : formatCurrencyAmount({ amount: limitUsd, currency: "USD" }, locale);
  const cost =
    limit === null
      ? spent
      : gt({
          context: "money spent, out of the most that may be spent",
        })`${{ spent }} of ${{ limit }}`;
  return (
    <>
      <SharedTooltipTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            aria-label={gt`${{ cost }}. Show what it went on`}
            onClick={() => setOpen(true)}
          />
        }
        label={<T>What the whole factory cost so far. Click to see where it went.</T>}
      >
        <span className="tabular-nums">{cost}</span>
      </SharedTooltipTrigger>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <FactoryCostBreakdown usage={usage} tasks={tasks} />
        </DialogPopup>
      </Dialog>
    </>
  );
}

function FactoryCostBreakdown({
  usage,
  tasks,
}: {
  readonly usage: ReadonlyArray<FactoryThreadUsage>;
  readonly tasks: ReadonlyArray<FactoryTask>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const costText = useFactoryCostText();
  const [view, setView] = useState<"tasks" | "models">("tasks");
  const total = factoryCost(usage);
  const byTask = costByTask(usage);
  const byModel = costByModel(usage);
  const largest = costSize((view === "tasks" ? byTask : byModel)[0]?.cost ?? total);
  const gaps = usageGaps(usage);
  const unpriced = byModel.filter((model) => model.unpriced);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>
            Factory cost: <Var>{costText(total)}</Var>
          </T>
        </DialogTitle>
        <DialogDescription>
          <T>
            Every agent of this factory counts: the orchestrator, workers, testers and reviewers.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <ToggleGroup
          aria-label={gt`Break the cost down by`}
          value={[view]}
          onValueChange={([next]) => {
            if (next === "tasks" || next === "models") setView(next);
          }}
        >
          <ToggleGroupItem value="tasks">
            <T context="break a cost down by task">Tasks</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="models">
            <T context="break a cost down by AI model">Models</T>
          </ToggleGroupItem>
        </ToggleGroup>
        {usage.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <T>Nothing was used yet.</T>
          </p>
        ) : view === "tasks" ? (
          <ul className="space-y-3" aria-label={gt`Cost by task`}>
            {byTask.map((group) => {
              const task = tasks.find(({ number }) => number === group.taskNumber);
              return (
                <li key={group.key}>
                  <CostRow
                    label={
                      group.taskNumber !== null
                        ? `#${group.taskNumber}${task === undefined ? "" : ` ${task.title}`}`
                        : group.stageNumber !== null
                          ? gt`Checks of stage ${{ number: group.stageNumber }}`
                          : gt`Orchestrator`
                    }
                    cost={costText(group.cost)}
                    share={largest === 0 ? 0 : costSize(group.cost) / largest}
                  />
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {group.lines.map((line) => (
                      <li key={line.key} className="flex items-baseline gap-2">
                        <span className="min-w-0 truncate">
                          {messages(FACTORY_ROLE_LABELS[line.role])}
                          {" · "}
                          {line.model === null
                            ? gt`part of it is not known`
                            : formatModelSlugName(line.model)}
                        </span>
                        <span className="ms-auto shrink-0 tabular-nums">
                          {line.model === null
                            ? null
                            : `${gt`${{ tokens: formatTokens(line.tokens, locale) }} tokens`} · ${costText(line.cost)}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className="space-y-3" aria-label={gt`Cost by model`}>
            {byModel.map((model) => (
              <li key={model.model}>
                <CostRow
                  label={formatModelSlugName(model.model)}
                  detail={gt`${{ tokens: formatTokens(model.tokens, locale) }} tokens`}
                  cost={costText(model.cost)}
                  share={largest === 0 ? 0 : costSize(model.cost) / largest}
                />
              </li>
            ))}
          </ul>
        )}
        {total.atLeast ? (
          <div className="space-y-1.5 rounded-lg bg-warning-surface p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium text-warning-foreground">
              <TriangleAlertIcon aria-hidden className="size-3.5" />
              <T>The real cost is higher</T>
            </p>
            {unpriced.length > 0 ? (
              <p>
                <T>
                  No price is known for{" "}
                  <Var>{unpriced.map(({ model }) => formatModelSlugName(model)).join(", ")}</Var>.
                </T>{" "}
                <Link className="underline underline-offset-2" to="/usage">
                  <T>Set a price</T>
                </Link>
              </p>
            ) : null}
            {gaps.has("access_needed") ? (
              <p>
                <T>The provider's history knows more, but reading it is not allowed.</T>{" "}
                <Link className="underline underline-offset-2" to="/settings/providers">
                  <T>Open provider settings</T>
                </Link>
              </p>
            ) : null}
            {gaps.has("no_data") ? (
              <p>
                <T>The provider did not report what some of the work cost.</T>
              </p>
            ) : null}
            {gaps.has("interrupted") ? (
              <p>
                <T>A reply was cut off before the provider wrote down its cost.</T>
              </p>
            ) : null}
          </div>
        ) : null}
        {total.approximate ? (
          <p className="text-xs text-muted-foreground">
            <T>
              ≈ means that some of it was worked out from a price list instead of being reported.
            </T>
          </p>
        ) : null}
      </DialogPanel>
    </>
  );
}

function CostRow({
  label,
  detail,
  cost,
  share,
}: {
  readonly label: string;
  readonly detail?: string;
  readonly cost: string;
  /** Of the largest row, from 0 to 1. */
  readonly share: number;
}) {
  return (
    <>
      <div className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 truncate font-medium">{label}</span>
        <span className="ms-auto shrink-0 tabular-nums">
          {detail === undefined ? null : (
            <span className="me-2 text-xs text-muted-foreground">{detail}</span>
          )}
          {cost}
        </span>
      </div>
      <div aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
      </div>
    </>
  );
}
