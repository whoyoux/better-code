import {
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  ProviderInstanceId,
} from "@better-code/contracts";
import { formatModelSelectionEffort } from "@better-code/client-runtime/state/thread-execution";
import { createModelSelection, formatModelSlugName } from "@better-code/shared/model";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Button } from "../ui/button";

interface FactoryPlace {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

function useInstanceEntries({ environmentId, projectId }: FactoryPlace) {
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  return {
    providers,
    settings,
    entries: providerInstanceEntriesFor(providers, settings, projectId),
  };
}

/** A model with its provider's icon and its effort. */
export function FactoryModelLabel({
  selection,
  ...place
}: FactoryPlace & { readonly selection: ModelSelection }) {
  const { entries } = useInstanceEntries(place);
  const entry = entries.find(({ instanceId }) => instanceId === selection.instanceId);
  const model = entry?.models.find(({ slug }) => slug === selection.model);
  const effort = formatModelSelectionEffort(selection, entry?.models);
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {entry === undefined ? null : (
        <ProviderInstanceIcon
          driverKind={entry.driverKind}
          displayName={entry.displayName}
          acpRegistryAgentId={entry.acpRegistryAgentId}
          acpRegistryIconUrl={entry.acpRegistryIconUrl}
          iconClassName="size-3"
        />
      )}
      <span className="truncate">
        {model === undefined
          ? formatModelSlugName(selection.model)
          : getTriggerDisplayModelName(model, entry?.driverKind)}
      </span>
      {effort === null ? null : <span className="shrink-0 text-muted-foreground">{effort}</span>}
    </span>
  );
}

/** Picks a model and its effort, or leaves the choice to the orchestrator. */
export function FactoryModelField({
  value,
  emptyLabel,
  label,
  disabled = false,
  onChange,
  ...place
}: FactoryPlace & {
  readonly value: ModelSelection | null;
  /** Shown while nothing is picked. */
  readonly emptyLabel: string;
  /** What the model is for, for screen readers. */
  readonly label: string;
  readonly disabled?: boolean;
  readonly onChange: (value: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const { entries, providers, settings } = useInstanceEntries(place);
  const activeInstanceId =
    value?.instanceId ??
    entries.find(({ enabled }) => enabled)?.instanceId ??
    ProviderInstanceId.make("bettercode_no_provider");
  const entry = entries.find(({ instanceId }) => instanceId === value?.instanceId);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <ProviderModelPicker
        environmentId={place.environmentId}
        activeInstanceId={activeInstanceId}
        model={value?.model ?? ""}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={getCustomModelOptionsByInstance(
          settings,
          providers,
          activeInstanceId,
          value?.model ?? "",
        )}
        isComposerOwned={false}
        disabled={disabled}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        triggerAriaLabel={label}
        {...(value === null ? { triggerLabel: emptyLabel } : {})}
        onInstanceModelChange={(instanceId, model) => {
          if (instanceId === value?.instanceId && model === value.model) return;
          onChange(createModelSelection(instanceId, model));
        }}
      />
      {value !== null && entry !== undefined ? (
        <TraitsPicker
          provider={entry.driverKind}
          models={entry.models}
          model={value.model}
          modelOptions={value.options ?? []}
          allowPromptInjectedEffort={false}
          includePlanAgent={selectsPlanAgent(value.options)}
          disabled={disabled}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onModelOptionsChange={(options) =>
            onChange(createModelSelection(value.instanceId, value.model, options))
          }
        />
      ) : null}
      {value === null ? null : (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          disabled={disabled}
          aria-label={gt`Clear the choice: ${{ label }}`}
          onClick={() => onChange(null)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
