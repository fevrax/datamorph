import { t } from "@/i18n";
import toast from "@/utils/toast";
import { LOCAL_TIME_ZONE, normalizeTimeZone } from "@/utils/timeZone";
// useSettingsStore.ts
import { create } from "zustand";
import { devtools, subscribeWithSelector } from "zustand/middleware";

import { StorageManager } from "@/lib/storage/StorageManager";
import {
  normalizeLocale,
  setLocalePreference,
  type Locale,
} from "@/i18n/locale";

const storageManager = new StorageManager();

// 定义聊天窗口样式类型
export type ChatStyle = "bubble" | "document";

// 定义字体大小类型
export type FontSize = "small" | "medium" | "large";

// 定义 Monaco 编辑器 CDN 类型
export type MonacoEditorCDN = "local" | "cdn";

// 全局设置状态接口
export interface SettingsState {
  locale?: Locale;
  shareSite?: string;
  autoCheckDesktopUpdates: boolean;
  autoDownloadDesktopUpdates: boolean;
  ignoredDesktopUpdate?: string;
  desktopUpdateReminder?: { version: string; until: number };
  desktopUpdateCheckedAt?: number;
  setShareSite: (site: string) => Promise<void>;
  setInterfaceLocale: (locale: Locale) => Promise<void>;
  // 侧边栏展开状态
  expandSidebar: boolean;
  // Monaco 编辑器 CDN 配置
  monacoEditorCDN: MonacoEditorCDN;
  // 聊天窗口样式
  chatStyle: ChatStyle;
  // 字体大小设置
  fontSize: FontSize;
  // 解码器设置
  timestampDecoderEnabled: boolean;
  timestampTimeZone: string;
  base64DecoderEnabled: boolean;
  unicodeDecoderEnabled: boolean;
  urlDecoderEnabled: boolean;
  imageDecoderEnabled: boolean;
  embeddedJsonDecoderEnabled: boolean;
  colorDecoderEnabled: boolean;
  summaryDecoderEnabled: boolean;
  // 编辑器默认设置
  defaultIndentSize: number;
  formatOnFirstPaste: boolean;
  // 快捷键设置
  newTabShortcut: string;
  closeTabShortcut: string;
  // 本地数据持久化开关
  persistentDataEnabled: boolean;
  // AI 自动命名标签开关
  aiAutoTabNamingEnabled: boolean;

  // Actions
  setExpandSidebar: (value: boolean) => void;
  setMonacoEditorCDN: (value: MonacoEditorCDN) => void;
  setChatStyle: (value: ChatStyle) => void;
  setFontSize: (value: FontSize) => void;
  setTimestampDecoderEnabled: (value: boolean) => void;
  setTimestampTimeZone: (value: string) => void;
  setBase64DecoderEnabled: (value: boolean) => void;
  setUnicodeDecoderEnabled: (value: boolean) => void;
  setImageDecoderEnabled: (value: boolean) => void;
  setEmbeddedJsonDecoderEnabled: (value: boolean) => void;
  setColorDecoderEnabled: (value: boolean) => void;
  setSummaryDecoderEnabled: (value: boolean) => void;
  setUrlDecoderEnabled: (value: boolean) => void;
  setDefaultIndentSize: (value: number) => void;
  setFormatOnFirstPaste: (value: boolean) => void;
  setNewTabShortcut: (value: string) => void;
  setCloseTabShortcut: (value: string) => void;
  setPersistentDataEnabled: (value: boolean) => void;
  setAiAutoTabNamingEnabled: (value: boolean) => void;
  setSettings: (settings: Partial<SettingsState>) => void;
  syncSettingsStore: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>()(
  subscribeWithSelector(
    devtools(
      (set) => ({
        locale: undefined,
        shareSite: undefined,
        autoCheckDesktopUpdates: true,
        autoDownloadDesktopUpdates: false,
        setShareSite: async (shareSite) => {
          await useSettingsStore
            .getState()
            .syncSettingsStore()
            .then(() => {
              set({ shareSite });
              return flushSettingsStore();
            })
            .catch(reportSettingsSaveError);
        },
        setInterfaceLocale: async (locale) => {
          await useSettingsStore
            .getState()
            .syncSettingsStore()
            .then(() => {
              set({ locale });
              return flushSettingsStore();
            })
            .catch(reportSettingsSaveError);
        },
        // 初始状态
        expandSidebar: true,
        monacoEditorCDN: "local",
        chatStyle: "bubble",
        fontSize: "medium",
        timestampDecoderEnabled: true,
        timestampTimeZone: LOCAL_TIME_ZONE,
        base64DecoderEnabled: true,
        unicodeDecoderEnabled: true,
        urlDecoderEnabled: true,
        imageDecoderEnabled: true,
        embeddedJsonDecoderEnabled: true,
        colorDecoderEnabled: true,
        summaryDecoderEnabled: true,
        defaultIndentSize: 4,
        formatOnFirstPaste: true,
        newTabShortcut: "Ctrl+Shift+T",
        closeTabShortcut: "Ctrl+Shift+W",
        persistentDataEnabled: true,
        aiAutoTabNamingEnabled: false,

        // Actions 实现
        setExpandSidebar: (value: boolean) => set({ expandSidebar: value }),
        setMonacoEditorCDN: (value: MonacoEditorCDN) =>
          set({ monacoEditorCDN: value }),
        setChatStyle: (value: ChatStyle) => set({ chatStyle: value }),
        setFontSize: (value: FontSize) => set({ fontSize: value }),
        setTimestampDecoderEnabled: (value: boolean) =>
          set({ timestampDecoderEnabled: value }),
        setTimestampTimeZone: (value: string) =>
          set({ timestampTimeZone: normalizeTimeZone(value) }),
        setBase64DecoderEnabled: (value: boolean) =>
          set({ base64DecoderEnabled: value }),
        setUnicodeDecoderEnabled: (value: boolean) =>
          set({ unicodeDecoderEnabled: value }),
        setImageDecoderEnabled: (value: boolean) =>
          set({ imageDecoderEnabled: value }),
        setEmbeddedJsonDecoderEnabled: (value: boolean) =>
          set({ embeddedJsonDecoderEnabled: value }),
        setColorDecoderEnabled: (value: boolean) =>
          set({ colorDecoderEnabled: value }),
        setSummaryDecoderEnabled: (value: boolean) =>
          set({ summaryDecoderEnabled: value }),
        setUrlDecoderEnabled: (value: boolean) =>
          set({ urlDecoderEnabled: value }),
        setDefaultIndentSize: (value: number) =>
          set({ defaultIndentSize: value }),
        setFormatOnFirstPaste: (value: boolean) =>
          set({ formatOnFirstPaste: value }),
        setNewTabShortcut: (value: string) => set({ newTabShortcut: value }),
        setCloseTabShortcut: (value: string) =>
          set({ closeTabShortcut: value }),
        setPersistentDataEnabled: (value: boolean) => {
          if (!settingsLoaded)
            pendingSettingsEdits.persistentDataEnabled = value;
          set({ persistentDataEnabled: value });
        },
        setAiAutoTabNamingEnabled: (value: boolean) =>
          set({ aiAutoTabNamingEnabled: value }),
        setSettings: (settings: Partial<SettingsState>) => set(settings),
        // 从存储同步设置数据
        syncSettingsStore: () => {
          if (settingsLoaded) return Promise.resolve();
          return (settingsHydration ??= (async () => {
            const settings =
              await storageManager.get<SettingsState>(DB_SETTINGS);
            const edits = pendingSettingsEdits;
            pendingSettingsEdits = {};
            settingsLoaded = true;
            if (settings || Object.keys(edits).length) {
              set({
                ...(settings && {
                  ...settings,
                  locale: normalizeLocale(settings.locale),
                  timestampTimeZone: normalizeTimeZone(
                    settings.timestampTimeZone,
                  ),
                  aiAutoTabNamingEnabled: Boolean(
                    settings.aiAutoTabNamingEnabled,
                  ),
                }),
                // Tab persistence must see the restored settings and the
                // current session's choices together.
                ...edits,
              });
            }
          })().finally(() => {
            settingsHydration = undefined;
          }));
        },
      }),
      { name: "settingsStore", enabled: true },
    ),
  ),
);

const DB_SETTINGS = "settings";
let settingsHydration: Promise<void> | undefined;
let settingsLoaded = false;
let pendingSettingsEdits: Partial<SettingsState> = {};

// 防抖保存设置到存储
let settingsSaveTimeout: NodeJS.Timeout;
const timeout = 1000;

const getPersistedSettings = (settings: SettingsState) => ({
  locale: settings.locale,
  shareSite: settings.shareSite,
  autoCheckDesktopUpdates: settings.autoCheckDesktopUpdates,
  autoDownloadDesktopUpdates: settings.autoDownloadDesktopUpdates,
  ignoredDesktopUpdate: settings.ignoredDesktopUpdate,
  desktopUpdateReminder: settings.desktopUpdateReminder,
  desktopUpdateCheckedAt: settings.desktopUpdateCheckedAt,
  expandSidebar: settings.expandSidebar,
  monacoEditorCDN: settings.monacoEditorCDN,
  chatStyle: settings.chatStyle,
  fontSize: settings.fontSize,
  timestampDecoderEnabled: settings.timestampDecoderEnabled,
  timestampTimeZone: settings.timestampTimeZone,
  base64DecoderEnabled: settings.base64DecoderEnabled,
  unicodeDecoderEnabled: settings.unicodeDecoderEnabled,
  urlDecoderEnabled: settings.urlDecoderEnabled,
  imageDecoderEnabled: settings.imageDecoderEnabled,
  embeddedJsonDecoderEnabled: settings.embeddedJsonDecoderEnabled,
  colorDecoderEnabled: settings.colorDecoderEnabled,
  summaryDecoderEnabled: settings.summaryDecoderEnabled,
  defaultIndentSize: settings.defaultIndentSize,
  formatOnFirstPaste: settings.formatOnFirstPaste,
  newTabShortcut: settings.newTabShortcut,
  closeTabShortcut: settings.closeTabShortcut,
  persistentDataEnabled: settings.persistentDataEnabled,
  aiAutoTabNamingEnabled: settings.aiAutoTabNamingEnabled,
});

let pendingWrite = Promise.resolve();

function persistSettings(settings: SettingsState): Promise<void> {
  const data = getPersistedSettings(settings);
  const write = pendingWrite.then(() => storageManager.set(DB_SETTINGS, data));
  pendingWrite = write.catch(() => {});
  return write;
}

function reportSettingsSaveError(error: unknown) {
  console.error("Settings save failed", error);
  toast.error(
    t("设置未能保存到本地"),
    t("当前设置仍在本窗口生效，请检查可用存储空间。"),
  );
}

export async function flushSettingsStore({
  throwOnError = false,
} = {}): Promise<void> {
  clearTimeout(settingsSaveTimeout);
  await useSettingsStore.getState().syncSettingsStore();
  const settings = useSettingsStore.getState();
  await persistSettings(settings);
  if (
    throwOnError &&
    JSON.stringify(getPersistedSettings(settings)) !==
      JSON.stringify(getPersistedSettings(useSettingsStore.getState()))
  ) {
    throw new Error("Settings changed while saving");
  }
}

useSettingsStore.subscribe((state) => state.locale, setLocalePreference);

useSettingsStore.subscribe(
  (state) => state,
  (settings, previous) => {
    // A snapshot built before a successful read can contain defaults for
    // existing settings. Keep only the fields changed in this session.
    if (!settingsLoaded) {
      const before = getPersistedSettings(previous);
      for (const [key, value] of Object.entries(
        getPersistedSettings(settings),
      )) {
        if (!Object.is(before[key as keyof typeof before], value)) {
          Object.assign(pendingSettingsEdits, { [key]: value });
        }
      }
      return;
    }
    clearTimeout(settingsSaveTimeout);
    settingsSaveTimeout = setTimeout(() => {
      void persistSettings(settings).catch(reportSettingsSaveError);
    }, timeout);
  },
);
