import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { normalizeSearchQuery } from "@better-code/shared/searchRanking";
import { useGT, useLocale } from "gt-react";
import { ChevronDownIcon, ListFilterIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSearchInput,
  MenuTrigger,
} from "../ui/menu";
import { KiloModelVendorIcon } from "./KiloModelVendorIcon";
import type { KiloModelVendor } from "./kiloModelVendors";

export type KiloModelVendorChoice = KiloModelVendor & { count: number };

export function KiloModelVendorFilter({
  choices,
  selected,
  onChange,
}: {
  choices: ReadonlyArray<KiloModelVendorChoice>;
  selected: KiloModelVendorChoice | undefined;
  onChange: (id: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const normalized = normalizeSearchQuery(query);
  const visible = choices.filter(
    (vendor) =>
      normalizeSearchQuery(vendor.name).includes(normalized) ||
      normalizeSearchQuery(vendor.id).includes(normalized),
  );
  const label = selected?.name ?? gt`All providers`;
  const searchLabel = gt`Search providers`;

  return (
    <div className="shrink-0 px-3 pt-1 pb-1.5">
      <MenuPrimitive.FilterProvider
        filter={null}
        value={query}
        onValueChange={setQuery}
        autoHighlight
      >
        <Menu>
          <MenuTrigger
            aria-label={gt`Model provider: ${{ label }}`}
            render={<Button size="xs" variant="outline" className="max-w-full" />}
          >
            {selected ? (
              <KiloModelVendorIcon vendor={selected} />
            ) : (
              <ListFilterIcon className="size-3.5" aria-hidden />
            )}
            <span className="truncate">{label}</span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start" className="w-56" data-model-picker-option-menu>
            <MenuSearchInput
              autoFocus
              render={<MenuPrimitive.Input />}
              aria-label={searchLabel}
              placeholder={searchLabel}
            />
            <MenuPrimitive.List>
              <MenuRadioGroup value={selected?.id ?? ""} onValueChange={onChange}>
                {!normalized ? (
                  <MenuRadioItem value="" closeOnClick>
                    <span className="flex items-center gap-2 pe-2">
                      <ListFilterIcon className="size-4" aria-hidden />
                      <span className="flex-1">{gt`All providers`}</span>
                      <MenuRadioItemIndicator keepMounted className="data-unchecked:invisible" />
                    </span>
                  </MenuRadioItem>
                ) : null}
                {visible.map((vendor) => (
                  <MenuRadioItem key={vendor.id} value={vendor.id} label={vendor.name} closeOnClick>
                    <span className="flex min-w-0 items-center gap-2 pe-2">
                      <KiloModelVendorIcon vendor={vendor} />
                      <span className="flex-1 truncate">{vendor.name}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {vendor.count.toLocaleString(locale)}
                      </span>
                      <MenuRadioItemIndicator keepMounted className="data-unchecked:invisible" />
                    </span>
                  </MenuRadioItem>
                ))}
                {visible.length === 0 ? (
                  <MenuItem disabled>{gt`No providers found`}</MenuItem>
                ) : null}
              </MenuRadioGroup>
            </MenuPrimitive.List>
          </MenuPopup>
        </Menu>
      </MenuPrimitive.FilterProvider>
    </div>
  );
}
