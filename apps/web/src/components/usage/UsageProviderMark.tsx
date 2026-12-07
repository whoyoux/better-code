import type { UsageProviderKind } from "@better-code/contracts";

import { KiloModelVendorIcon } from "../chat/KiloModelVendorIcon";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { kiloModelVendor } from "../chat/kiloModelVendors";
import { PROVIDER_PRESENTATION, usageModelLabel } from "./usageProviders";

export function UsageProviderMark({
  provider,
  model,
  className,
}: {
  readonly provider: UsageProviderKind;
  readonly model?: string;
  readonly className: string;
}) {
  const isKilo = provider === "kilo";
  const vendor = isKilo && model ? kiloModelVendor("kilo", usageModelLabel(provider, model)) : null;
  if (vendor) return <KiloModelVendorIcon vendor={vendor} className={className} />;

  const presentation = PROVIDER_PRESENTATION[provider];
  return (
    <ProviderInstanceIcon
      driverKind={presentation.driverKind}
      displayName={presentation.label}
      acpRegistryAgentId={isKilo ? "kilo" : undefined}
      iconClassName={className}
    />
  );
}
