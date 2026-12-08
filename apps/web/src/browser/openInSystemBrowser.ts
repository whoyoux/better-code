import { isLoopbackHost } from "@better-code/shared/preview";
import { msg } from "gt-react";

import { m } from "~/i18n/messages";
import { readLocalApi } from "~/localApi";

/** The port of an http(s) URL on localhost, 127.0.0.1 or ::1; null for any other URL. */
export function loopbackWebPort(url: string): number | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!isLoopbackHost(parsed.hostname)) return null;
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

/** Opens a URL from an environment's output in the system browser. */
export async function openInSystemBrowser(url: string): Promise<void> {
  const api = readLocalApi();
  if (!api) throw new Error(m(msg("Link opening is unavailable.")));
  await api.shell.openExternal(url);
}
