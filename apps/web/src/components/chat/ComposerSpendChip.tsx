import type { ThreadProviderCost } from "@better-code/client-runtime/state/context-window";
import type { EnvironmentId } from "@better-code/contracts";
import {
  creditLeft,
  formatCreditLeft,
  formatCurrencyAmount,
} from "@better-code/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { RefreshIcon } from "../ui/refresh-icon";
import { useRefreshCredits } from "../usage/useRefreshCredits";
import { ComposerControl } from "./ComposerControl";
import type { ThreadDetailsUsageInput } from "./ThreadDetailsUsage";
import { resolveThreadCreditBalance } from "./ThreadDetailsUsage.logic";

type ComposerSpendInput = Omit<ThreadDetailsUsageInput, "contextWindow"> & {
  readonly cost: ReadonlyArray<ThreadProviderCost>;
};

/** What the chat cost and the account's credit left, on the thread status bar. */
export function ComposerSpendChip({
  environmentId,
  providerInstanceId,
  model,
  providers,
  sources,
  cost,
}: ComposerSpendInput & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const credit = resolveThreadCreditBalance(providerInstanceId, model, providers, sources, now);
  const credits = useRefreshCredits(environmentId, providerInstanceId);
  const charged = cost.filter((entry) => entry.amount !== 0);
  if (charged.length === 0 && credit === null) return null;

  const costValue =
    charged.length > 0
      ? charged.map((entry) => formatCurrencyAmount(entry, locale)).join(" + ")
      : null;
  const creditValue = credit ? formatCreditLeft(credit.balance, locale) : null;
  const outOfCredit = credit !== null && creditLeft(credit.balance).amount <= 0;
  // The minute clock can trail a read made this minute; that read is "just now".
  const checked = credit
    ? formatRelativeTimeLabel(credit.checkedAt, Math.max(now, Date.parse(credit.checkedAt)), m)
    : null;

  return (
    <Popover>
      <PopoverTrigger
        render={<ComposerControl size="xs" />}
        aria-label={[
          costValue ? gt`Cost of this chat: ${{ value: costValue }}` : null,
          creditValue ? gt`Credits left: ${{ value: creditValue }}` : null,
        ]
          .filter((part) => part !== null)
          .join(". ")}
        data-composer-spend-chip
        className="tabular-nums"
      >
        {costValue ? <span className="font-medium text-foreground/90">{costValue}</span> : null}
        {costValue && creditValue ? <span aria-hidden>·</span> : null}
        {creditValue ? (
          <span className={cn(outOfCredit && "text-error-foreground")}>
            {gt`${{ value: creditValue }} left`}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" className="w-64">
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 text-xs">
          {costValue ? (
            <>
              <span className="text-muted-foreground">
                <T>Cost of this chat</T>
              </span>
              <span className="text-end font-semibold tabular-nums">{costValue}</span>
            </>
          ) : null}
          {credit && creditValue ? (
            <>
              <span className="min-w-0 truncate text-muted-foreground">
                {credit.balance.label
                  ? gt`Credits left · ${{ account: credit.balance.label }}`
                  : gt`Credits left`}
              </span>
              <span
                className={cn(
                  "text-end font-semibold tabular-nums",
                  outOfCredit && "text-error-foreground",
                )}
              >
                {creditValue}
              </span>
            </>
          ) : null}
        </div>
        <div className="mt-2 flex items-center gap-1 border-t border-border/65 pt-2 text-xs text-muted-foreground">
          {checked ? (
            <span className="min-w-0 flex-1 truncate">{gt`Updated ${{ checked }}`}</span>
          ) : (
            <span className="flex-1" />
          )}
          {credit && credits ? (
            <Button
              variant="ghost"
              size="icon-tiny"
              aria-label={gt`Refresh credits`}
              title={gt`Refresh credits`}
              disabled={credits.refreshing}
              onClick={() => void credits.refresh()}
            >
              <RefreshIcon refreshing={credits.refreshing} />
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" render={<Link to="/usage" />}>
            <T>Open usage</T>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
