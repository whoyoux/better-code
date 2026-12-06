export type KiloModelVendor = {
  id: string;
  name: string;
};

const vendorNames = new Map([
  ["ai21", "AI21 Labs"],
  ["aion-labs", "AionLabs"],
  ["amazon", "Amazon"],
  ["anthropic", "Anthropic"],
  ["bytedance-seed", "ByteDance"],
  ["cohere", "Cohere"],
  ["deepseek", "DeepSeek"],
  ["google", "Google"],
  ["inclusionai", "InclusionAI"],
  ["kilo-auto", "Kilo Auto"],
  ["meta", "Meta"],
  ["minimax", "MiniMax"],
  ["mistralai", "Mistral"],
  ["moonshotai", "Moonshot AI"],
  ["nousresearch", "Nous Research"],
  ["nvidia", "NVIDIA"],
  ["openai", "OpenAI"],
  ["openrouter", "OpenRouter"],
  ["perplexity", "Perplexity"],
  ["qwen", "Qwen"],
  ["tencent", "Tencent"],
  ["x-ai", "xAI"],
  ["xiaomi", "Xiaomi"],
  ["z-ai", "Z.ai"],
]);

const vendorAliases = new Map([
  ["amazon-bedrock", "amazon"],
  ["meta-llama", "meta"],
  ["mistral", "mistralai"],
  ["moonshot", "moonshotai"],
  ["xai", "x-ai"],
  ["zai", "z-ai"],
  ["zhipuai", "z-ai"],
]);

export function kiloModelVendor(
  agentId: string | undefined,
  slug: string,
): KiloModelVendor | undefined {
  if (agentId !== "kilo") return undefined;
  const [backend, vendor, model] = slug.toLowerCase().split("/", 3);
  if (!backend || !vendor) return undefined;
  // Gateway aliases use ~ before the author. Direct provider IDs already name the author.
  const author = (
    model && (backend === "kilo" || backend === "openrouter") ? vendor : backend
  ).replace(/^~/, "");
  const id = vendorAliases.get(author) ?? author;
  const name =
    vendorNames.get(id) ??
    id.replace(
      /(^|-)([a-z])/g,
      (_, separator, char: string) => (separator ? " " : "") + char.toUpperCase(),
    );
  return id ? { id, name } : undefined;
}
