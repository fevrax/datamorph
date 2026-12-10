import { buildTarget, getUtoolsHost } from "@/platform";

export const DEFAULT_SHARE_SITE = "https://data.ssooai.com";

export function normalizeShareSite(value: string): string {
  const url = new URL(value.trim());
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error("Expected an HTTP or HTTPS site origin");
  }
  return url.origin;
}

export function shareSite(configured?: string): string {
  if (buildTarget === "web" && !getUtoolsHost()) return window.location.origin;
  if (configured) {
    try {
      return normalizeShareSite(configured);
    } catch {
      return DEFAULT_SHARE_SITE;
    }
  }
  return DEFAULT_SHARE_SITE;
}
