import { confirm } from "@tauri-apps/plugin-dialog";
import { t } from "@/i18n";
import { flushAllStores } from "@/store/flushAllStores";
import { useOpenAIConfigStore } from "@/store/useOpenAIConfigStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTabStore } from "@/store/useTabStore";
import { desktopUpdater } from "./desktopUpdater";

let workspaceLocked = false;
export const isWorkspaceLocked = () => workspaceLocked;

export function hasVolatileWorkspace(): boolean {
  return (
    !useSettingsStore.getState().persistentDataEnabled &&
    useTabStore
      .getState()
      .tabs.some(
        (tab) =>
          tab.content.length ||
          tab.diffModifiedValue?.length ||
          tab.history.length ||
          Object.keys(tab.toolState).length,
      )
  );
}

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
): Promise<boolean> {
  await saveBeforeUpdate(() => useTabStore.getState().syncTabStore());
  const initialTabs = useTabStore.getState().tabs;
  const allowDiscard = hasVolatileWorkspace();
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
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.blur();
  const preventEditing = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  workspaceLocked = true;
  document.body.inert = true;
  window.addEventListener("keydown", preventEditing, true);
  window.addEventListener("beforeinput", preventEditing, true);
  try {
    changeStage("saving");
    await saveBeforeUpdate(async () => {
      await useTabStore.getState().syncTabStore();
      const workspace = useTabStore.getState();
      if (
        workspace.storageError ||
        (hasVolatileWorkspace() &&
          (!allowDiscard || workspace.tabs !== initialTabs))
      )
        throw new Error("Workspace needs attention");
      await useOpenAIConfigStore.getState().flushConfig();
      await flushAllStores({ throwOnError: true });
      if (
        hasVolatileWorkspace() &&
        workspace.tabs !== useTabStore.getState().tabs
      ) {
        throw new Error("Workspace changed while saving");
      }
    });
    changeStage("installing");
    await desktopUpdater.install();
    return true;
  } catch (error) {
    document.body.inert = false;
    workspaceLocked = false;
    window.removeEventListener("keydown", preventEditing, true);
    window.removeEventListener("beforeinput", preventEditing, true);
    if (focused instanceof HTMLElement) focused.focus();
    throw error;
  }
}
