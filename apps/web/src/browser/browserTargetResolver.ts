import { normalizePreviewUrl } from "@better-code/shared/preview";

export { normalizeHostname, isLocalLoopbackHost } from "@better-code/shared/hostClassification";

/** The URL an in-app or system browser tab loads for a server discovered on this machine. */
export const resolveServerUrl = (rawUrl: string): string => {
  try {
    const url = new URL(normalizePreviewUrl(rawUrl));
    // A server bound to every interface answers on loopback.
    if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
    return url.toString();
  } catch {
    return rawUrl;
  }
};
