import { getUtoolsHost } from "../utoolsHost";

export const DesktopIntegration = () => null;
export const DesktopUpdateAbout = () => null;
export const DesktopRuntimeVersion = () => null;

export function openExternal(url: string): void {
  const host = getUtoolsHost();
  if (host?.shellOpenExternal) host.shellOpenExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export function saveFile(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function writeClipboardText(text: string): Promise<void> {
  const host = getUtoolsHost();
  if (host?.copyText) {
    host.copyText(text);
    return;
  }
  await navigator.clipboard.writeText(text);
}

export async function readClipboardText(): Promise<string> {
  const host = getUtoolsHost();
  return host?.readText ? host.readText() : navigator.clipboard.readText();
}

export async function registerDesktopLifecycle(): Promise<void> {}

export { fetchShare } from "../utoolsHost";
