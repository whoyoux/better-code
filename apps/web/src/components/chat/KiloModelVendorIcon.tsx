import { providerInstanceInitials } from "@better-code/client-runtime/state/provider-instance-display";
import ai21 from "~/assets/kilo-model-vendors/ai21.svg";
import bytedance from "~/assets/kilo-model-vendors/bytedance.svg";
import cohere from "~/assets/kilo-model-vendors/cohere.svg";
import deepseek from "~/assets/kilo-model-vendors/deepseek.svg";
import gemini from "~/assets/kilo-model-vendors/gemini.svg";
import meta from "~/assets/kilo-model-vendors/meta.svg";
import minimax from "~/assets/kilo-model-vendors/minimax.svg";
import mistral from "~/assets/kilo-model-vendors/mistral.svg";
import moonshot from "~/assets/kilo-model-vendors/moonshot.svg";
import nousresearch from "~/assets/kilo-model-vendors/nousresearch.svg";
import nvidia from "~/assets/kilo-model-vendors/nvidia.svg";
import perplexity from "~/assets/kilo-model-vendors/perplexity.svg";
import qwen from "~/assets/kilo-model-vendors/qwen.svg";
import tencent from "~/assets/kilo-model-vendors/tencent.svg";
import xai from "~/assets/kilo-model-vendors/xai.svg";
import zai from "~/assets/kilo-model-vendors/zai.svg";
import { cn } from "~/lib/utils";
import { ClaudeAI, OpenAI, OpenRouterIcon } from "../Icons";
import type { KiloModelVendor } from "./kiloModelVendors";

const logos = new Map([
  ["ai21", { asset: ai21 }],
  ["bytedance-seed", { asset: bytedance, color: "text-[#3c91e6]" }],
  ["cohere", { asset: cohere, color: "text-[#c9814b]" }],
  ["deepseek", { asset: deepseek, color: "text-[#5474ff]" }],
  ["google", { asset: gemini, color: "text-[#4d83ec]" }],
  ["meta", { asset: meta, color: "text-[#3b82f6]" }],
  ["minimax", { asset: minimax, color: "text-[#df448f]" }],
  ["mistralai", { asset: mistral, color: "text-[#d57219] dark:text-[#ffac54]" }],
  ["moonshotai", { asset: moonshot }],
  ["nousresearch", { asset: nousresearch }],
  ["nvidia", { asset: nvidia, color: "text-[#628f04] dark:text-[#87bd28]" }],
  ["perplexity", { asset: perplexity, color: "text-[#198696] dark:text-[#5bc5cf]" }],
  ["qwen", { asset: qwen, color: "text-[#7762ef]" }],
  ["tencent", { asset: tencent, color: "text-[#329bdb]" }],
  ["x-ai", { asset: xai }],
  ["z-ai", { asset: zai }],
]);

export function KiloModelVendorIcon({
  vendor,
  className,
}: {
  vendor: KiloModelVendor;
  className?: string | undefined;
}) {
  const logo = logos.get(vendor.id);
  return (
    <span
      aria-hidden
      data-kilo-model-vendor={vendor.id}
      className={cn("inline-flex size-4 shrink-0 items-center justify-center", className)}
    >
      {vendor.id === "openai" ? (
        <OpenAI className="size-4" />
      ) : vendor.id === "anthropic" ? (
        <ClaudeAI className="size-4 text-[#d97757]" />
      ) : vendor.id === "openrouter" ? (
        <OpenRouterIcon className="size-4" />
      ) : logo ? (
        <span
          className={cn("size-full bg-current", logo.color)}
          style={{ mask: `url("${logo.asset}") center / contain no-repeat` }}
        />
      ) : (
        <span className="flex size-full items-center justify-center rounded bg-foreground/10 text-5xs font-semibold text-muted-foreground">
          {providerInstanceInitials(vendor.name)}
        </span>
      )}
    </span>
  );
}
