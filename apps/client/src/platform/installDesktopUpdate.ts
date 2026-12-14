import { confirm } from "@tauri-apps/plugin-dialog";
import { t } from "@/i18n";
import { flushAllStores } from "@/store/flushAllStores";
import { useOpenAIConfigStore } from "@/store/useOpenAIConfigStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTabStore } from "@/store/useTabStore";
import { desktopUpdater } from "./desktopUpdater";
import { isWorkspaceLocked, setWorkspaceLocked } from "./workspaceEditLock";

export async function saveBeforeUpdate(
  save: () => Promise<void>,
  timeoutMs = 5_000,
): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      save().catch(() => Promise.reject("save")),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject("save-timeout"), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function installDesktopUpdate(
  changeStage: (stage: "saving" | "installing") => void,
  confirmInstallation = confirm,
  saveTimeoutMs?: number,
): Promise<boolean> {
  await saveBeforeUpdate(async () => {
    await useSettingsStore.getState().syncSettingsStore();
    await useTabStore.getState().syncTabStore();
    if (useTabStore.getState().restoreFailed)
      throw new Error("Workspace restoration failed");
  }, saveTimeoutMs);
  const initialTabs = useTabStore.getState().tabs;
  const allowDiscard = !useSettingsStore.getState().persistentDataEnabled;
  const accepted = await confirmInstallation(
    allowDiscard
      ? t(
          "本地持久化已关闭。安装会丢弃当前工作区。请选择取消并先导出，或确认放弃内容并重启。",
        )
      : t("安装前会保存工作区和设置。现在安装并重启 Datamorph 吗？"),
    {
      title: t("安装并重启"),
      kind: allowDiscard ? "warning" : "info",
      okLabel: allowDiscard ? t("放弃内容并安装") : t("安装并重启"),
      cancelLabel: t("取消"),
    },
  );
  if (!accepted) return false;
  if (isWorkspaceLocked()) return false;
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.blur();
  const preventEditing = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  setWorkspaceLocked(true);
  document.body.inert = true;
  window.addEventListener("keydown", preventEditing, true);
  window.addEventListener("beforeinput", preventEditing, true);
  try {
    changeStage("saving");
    await saveBeforeUpdate(async () => {
      const workspace = useTabStore.getState();
      if (
        workspace.restoreFailed ||
        (!useSettingsStore.getState().persistentDataEnabled &&
          (!allowDiscard || workspace.tabs !== initialTabs))
      )
        throw new Error("Workspace needs attention");
      await useOpenAIConfigStore.getState().flushConfig();
      await flushAllStores({ throwOnError: true });
      if (
        !useSettingsStore.getState().persistentDataEnabled &&
        workspace.tabs !== useTabStore.getState().tabs
      ) {
        throw new Error("Workspace changed while saving");
      }
    }, saveTimeoutMs);
    changeStage("installing");
    await desktopUpdater.install();
    return true;
  } catch (error) {
    document.body.inert = false;
    setWorkspaceLocked(false);
    window.removeEventListener("keydown", preventEditing, true);
    window.removeEventListener("beforeinput", preventEditing, true);
    if (focused instanceof HTMLElement) focused.focus();
    throw error;
  }
}
