import { t } from "@/i18n";

declare const __BUILD_TARGET__: "web" | "desktop" | "utools";

export const buildTarget =
  typeof __BUILD_TARGET__ === "undefined" ? "web" : __BUILD_TARGET__;

interface UtoolsHost {
  shellOpenExternal?: (url: string) => void;
  copyText?: (text: string) => void;
  readText?: () => string;
}

export function getUtoolsHost(): UtoolsHost | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window as Window & { utools?: UtoolsHost }).utools;
}

export const isDesktopApp = buildTarget === "desktop";
export const isUtoolsAvailable =
  typeof window !== "undefined" && "utools" in window;
export const siteAIProxyAvailable = () =>
  buildTarget === "web" &&
  !isUtoolsAvailable &&
  typeof window !== "undefined" &&
  /^https?:$/.test(window.location.protocol);

export function openExternal(url: string): void {
  if (buildTarget === "desktop") {
    void import("@tauri-apps/plugin-opener")
      .then(({ openUrl }) => openUrl(url))
      .catch(console.error);
    return;
  }
  const host = getUtoolsHost();
  if (host?.shellOpenExternal) host.shellOpenExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export function saveFile(name: string, blob: Blob): void {
  if (buildTarget === "desktop") {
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
    return;
  }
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
