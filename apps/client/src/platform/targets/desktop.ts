import { t } from "@/i18n";
import { lazy } from "react";

export const DesktopIntegration = lazy(() =>
  import("@/components/desktop/DesktopUpdates").then(
    ({ DesktopIntegration }) => ({ default: DesktopIntegration }),
  ),
);
export const DesktopUpdateAbout = lazy(() =>
  import("@/components/desktop/DesktopUpdates").then(
    ({ DesktopUpdateAbout }) => ({ default: DesktopUpdateAbout }),
  ),
);
export const DesktopRuntimeVersion = lazy(() =>
  import("@/components/desktop/DesktopUpdates").then(
    ({ DesktopRuntimeVersion }) => ({ default: DesktopRuntimeVersion }),
  ),
);

export function openExternal(url: string): void {
  void import("@tauri-apps/plugin-opener")
    .then(({ openUrl }) => openUrl(url))
    .catch(console.error);
}

export function saveFile(name: string, blob: Blob): void {
  void (async () => {
    const [{ save }, { writeFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await save({ defaultPath: name });
    if (path !== null) {
      await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    }
  })().catch(async (error) => {
    console.error(error);
    const { default: toast } = await import("@/utils/toast");
    toast.error(t("保存失败 · 请下载备份"));
  });
}

export async function writeClipboardText(text: string): Promise<void> {
  const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
  return writeText(text);
}

export async function readClipboardText(): Promise<string> {
  const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
  return readText();
}

export async function registerDesktopLifecycle(): Promise<void> {
  const lifecycle = await import("../desktopLifecycle");
  await lifecycle.registerDesktopLifecycle();
}

export const fetchShare: typeof fetch = async (input, init) => {
  const { fetch } = await import("@tauri-apps/plugin-http");
  return fetch(input, { ...init, maxRedirections: 0 });
};
