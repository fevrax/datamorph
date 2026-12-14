import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { editor } from "monaco-editor";
import { t, type StaticMessage } from "@/i18n";
import { subscribeLocale } from "@/i18n/locale";
import {
  openExternal,
  readClipboardText,
  saveFile,
  writeClipboardText,
} from "@/platform";
import { isWorkspaceLocked } from "@/platform/installDesktopUpdate";
import { flushAllStores } from "@/store/flushAllStores";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTabStore } from "@/store/useTabStore";
import {
  checkDesktopUpdate,
  confirmDesktopInstallation,
  downloadDesktopUpdate,
  isUpdateBusy,
  useUpdateStore,
} from "@/store/useUpdateStore";
import { documentDownloadName } from "@/utils/dataFormats";
import { REPOSITORY_URL, releaseUrl } from "@/utils/appVersion";
import toast from "@/utils/toast";

const menuLabels = {
  file: "文件",
  edit: "编辑",
  view: "视图",
  window: "窗口",
  help: "帮助",
  about: "关于 Datamorph",
  settings: "设置…",
  quit: "退出 Datamorph",
  hide: "隐藏 Datamorph",
  "hide-others": "隐藏其他应用",
  "show-all": "显示全部",
  "new-tab": "新建标签",
  open: "打开文件…",
  save: "保存",
  "save-as": "另存为…",
  "close-tab": "关闭标签页",
  undo: "撤销",
  redo: "重做",
  cut: "剪切",
  copy: "复制",
  paste: "粘贴",
  "select-all": "全选",
  "zoom-in": "放大",
  "zoom-out": "缩小",
  "zoom-reset": "恢复默认缩放",
  fullscreen: "切换全屏",
  minimize: "最小化",
  maximize: "最大化",
  "switch-window": "切换窗口",
  docs: "使用文档",
  repository: "GitHub 仓库",
  feedback: "问题反馈",
  "data-directory": "打开数据目录",
} satisfies Record<string, StaticMessage>;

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

export async function openDesktopDocuments() {
  const paths = await open({ multiple: true });
  if (!paths?.length) return false;
  for (const path of paths) {
    const content = await readTextFile(path);
    if (isWorkspaceLocked()) return false;
    useTabStore.getState().addTab(path.split(/[/\\]/).at(-1), content);
  }
  return true;
}

function saveActiveDocument() {
  const tab = useTabStore.getState().activeTab();
  if (!tab) return;
  const name = documentDownloadName(
    tab.title,
    tab.editorSettings.language,
    tab.editorSettings.filename,
  );
  saveFile(name, new Blob([tab.content], { type: "text/plain;charset=utf-8" }));
}

async function edit(action: string) {
  const active = document.activeElement;
  const current = editor
    .getEditors()
    .find(
      (instance) =>
        instance.hasTextFocus() || instance.getDomNode()?.contains(active),
    );
  if (current) {
    if (action === "undo" || action === "redo" || action === "selectAll") {
      current.trigger("menu", action, null);
    } else if (action === "paste") {
      const text = await readClipboardText();
      if (!isWorkspaceLocked()) current.trigger("menu", "paste", { text });
    } else {
      const model = current.getModel();
      const selections = current.getSelections();
      const text = selections
        ?.map((selection) => model?.getValueInRange(selection) ?? "")
        .join("\n");
      if (!text || !selections) return;
      await writeClipboardText(text);
      if (
        action === "cut" &&
        !isWorkspaceLocked() &&
        current.getModel() === model
      ) {
        current.pushUndoStop();
        current.executeEdits(
          "menu",
          selections.map((range) => ({ range, text: "" })),
        );
        current.pushUndoStop();
      }
    }
    return;
  }
  if (action === "paste") {
    const text = await readClipboardText();
    if (!isWorkspaceLocked() && document.activeElement === active)
      document.execCommand("insertText", false, text);
  } else {
    document.execCommand(action);
  }
}

export function startDesktopMenu(navigate: (path: string) => void) {
  let active = true;
  let queue = Promise.resolve();
  const syncMenu = (rebuild: boolean) => {
    queue = queue
      .then(async () => {
        if (!active) return;
        const label = updateMenuLabel();
        const enabled = !isUpdateBusy(useUpdateStore.getState().stage);
        if (rebuild) {
          const labels = Object.fromEntries(
            Object.entries(menuLabels).map(([id, key]) => [id, t(key)]),
          );
          await invoke("desktop_menu_set", {
            labels: { ...labels, update: label },
            updateEnabled: enabled,
          });
        } else {
          await invoke("desktop_menu_update", { label, enabled });
        }
      })
      .catch(console.error);
  };
  const dispatch = async (id: string) => {
    if (isWorkspaceLocked()) return;
    const tabs = useTabStore.getState();
    switch (id) {
      case "about":
        navigate("/settings?section=about");
        break;
      case "settings":
        navigate("/settings");
        break;
      case "update": {
        const { stage, release, environment } = useUpdateStore.getState();
        if (stage === "ready") {
          navigate("/settings?section=about");
          await confirmDesktopInstallation();
        } else if (
          stage === "available" &&
          release &&
          release.version !== useSettingsStore.getState().ignoredDesktopUpdate
        ) {
          if (environment?.mode === "native") await downloadDesktopUpdate();
          else openExternal(releaseUrl(release.version));
        } else {
          navigate("/settings?section=about");
          await checkDesktopUpdate();
        }
        break;
      }
      case "new-tab":
        await tabs.syncTabStore();
        if (!isWorkspaceLocked()) {
          tabs.addTab();
          navigate("/");
        }
        break;
      case "open":
        await tabs.syncTabStore();
        if (!isWorkspaceLocked() && (await openDesktopDocuments()))
          navigate("/");
        break;
      case "save":
        if (useSettingsStore.getState().persistentDataEnabled) {
          await tabs.syncTabStore();
          await flushAllStores({ throwOnError: true });
          toast.success(t("工作区已保存"));
        } else saveActiveDocument();
        break;
      case "save-as":
        saveActiveDocument();
        break;
      case "close-tab":
        tabs.closeTab(tabs.activeTabKey);
        break;
      case "docs":
        openExternal(`${REPOSITORY_URL}#readme`);
        break;
      case "repository":
        openExternal(REPOSITORY_URL);
        break;
      case "feedback":
        openExternal(`${REPOSITORY_URL}/issues`);
        break;
      case "data-directory-error":
        toast.error(t("无法打开数据目录"));
        break;
      case "select-all":
        await edit("selectAll");
        break;
      case "undo":
      case "redo":
      case "cut":
      case "copy":
      case "paste":
        await edit(id);
        break;
    }
  };
  const listener = listen<string>("desktop://menu", ({ payload }) => {
    if (active)
      void dispatch(payload).catch((error) => {
        console.error(error);
        toast.error(
          payload === "open" ? t("无法读取文件") : t("保存失败 · 请下载备份"),
        );
      });
  });
  void listener.then(() => syncMenu(true)).catch(console.error);
  const unsubscribeLocale = subscribeLocale(() => syncMenu(true));
  const menuState = () =>
    `${updateMenuLabel()}/${isUpdateBusy(useUpdateStore.getState().stage)}`;
  let previousMenu = menuState();
  const syncIfChanged = () => {
    const next = menuState();
    if (next === previousMenu) return;
    previousMenu = next;
    syncMenu(false);
  };
  const unsubscribeUpdate = useUpdateStore.subscribe(syncIfChanged);
  const unsubscribeIgnore = useSettingsStore.subscribe(
    (s) => s.ignoredDesktopUpdate,
    syncIfChanged,
  );
  return () => {
    active = false;
    unsubscribeLocale();
    unsubscribeUpdate();
    unsubscribeIgnore();
    void listener.then((unlisten) => unlisten()).catch(console.error);
  };
}
