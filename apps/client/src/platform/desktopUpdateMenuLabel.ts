import { t } from "@/i18n";
import { useSettingsStore } from "@/store/useSettingsStore";
import { isUpdateBusy, useUpdateStore } from "@/store/useUpdateStore";

export function downloadPercent(downloaded: number, total?: number) {
  return total && total > 0
    ? Math.min(100, Math.floor((downloaded * 100) / total))
    : undefined;
}

function updateMenuLabel() {
  const { stage, progress, release, environment } = useUpdateStore.getState();
  switch (stage) {
    case "checking":
      return t("正在检查更新…");
    case "available":
      if (release?.version === useSettingsStore.getState().ignoredDesktopUpdate)
        break;
      return environment?.mode === "native"
        ? t("下载更新…")
        : t("手动下载安装包");
    case "downloading": {
      const percent = downloadPercent(
        progress?.downloaded ?? 0,
        progress?.total,
      );
      return percent === undefined
        ? t("正在下载更新…")
        : t("正在下载更新（{0}%）", { 0: percent });
    }
    case "ready":
    case "confirming":
      return t("安装更新并重启…");
    case "saving":
      return t("正在保存工作区和设置…");
    case "installing":
      return t("正在安装更新…");
  }
  return t("检查更新…");
}

export function desktopUpdateMenuPresentation() {
  return {
    label: updateMenuLabel(),
    enabled: !isUpdateBusy(useUpdateStore.getState().stage),
  };
}
