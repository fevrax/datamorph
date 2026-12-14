import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "@/i18n";
import { flushAllStores } from "@/store/flushAllStores";
import toast from "@/utils/toast";
import { createCloseHandler } from "./closeAfterSaving";
import { beginDesktopExit } from "./desktopExit";

export async function registerDesktopLifecycle(): Promise<void> {
  const window = getCurrentWindow();
  const close = createCloseHandler(
    () => flushAllStores({ throwOnError: true }),
    () => window.destroy(),
    (reason, error) => {
      if (error) console.error(error);
      toast.error(
        reason === "timeout"
          ? t("保存尚未完成，请稍后重试关闭窗口。")
          : t("保存失败，请重试关闭窗口。"),
      );
    },
  );
  await window.onCloseRequested(async (event) => {
    event.preventDefault();
    const release = beginDesktopExit();
    if (!release) return;
    let destroyed = false;
    try {
      destroyed = await close();
    } finally {
      if (!destroyed) release();
    }
  });
}
