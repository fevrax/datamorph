import { saveFile } from "@/platform";
import { t } from "@/i18n";
import { isWorkspaceLocked } from "@/platform/workspaceEditLock";
import type { EncodingType, EncodingOptions } from "@/utils/encodingConverter";
import type { NamingFormat } from "@/utils/keyNamingConverter";
import { create } from "zustand";
import localforage from "localforage";
import { useSettingsStore } from "./useSettingsStore";
import type { Tool } from "./useToolboxStore";
import {
  retainHistory,
  snapshotBytes,
  HISTORY_BYTE_BUDGET,
  type DocumentSnapshot,
} from "./documentHistory";
import { generateUUID } from "@/utils/uuid";
import {
  UNTITLED_DOCUMENT_NAME,
  assignMissingDefaultTabNames,
  formatDefaultTabName,
  isDefaultDocumentName,
  nextDefaultTabNumber,
  parseDefaultTabNumber,
  supportsJsonOperations,
  type LanguageMode,
} from "@/utils/dataFormats";
export interface TextChange {
  rangeOffset: number;
  rangeLength: number;
  text: string;
}
export type TabHistoryItem = DocumentSnapshot;
export type DocumentView = "code" | "tree" | "table" | "columns" | "diff";
const isJsonView = (view: DocumentView) =>
  view === "tree" || view === "table" || view === "columns";
export type ToolId =
  | "protoSort"
  | "jsonPath"
  | "jsonAIRepair"
  | "jsonTypeConverter"
  | "dataFormatConverter"
  | "jwtParse"
  | "jsonKeyNaming"
  | "encodingConverter";
export type ToolStateValue =
  | string
  | number
  | boolean
  | null
  | Record<string, unknown>
  | unknown[];
export interface ToolStateById {
  protoSort: { inputValue: string; outputValue: string; hasResult: boolean };
  jsonPath: { inputValue: string };
  jsonAIRepair: { originalValue: string; fixedValue: string };
  jsonTypeConverter: {
    inputValue: string;
    outputValue: string;
    targetLanguage: string;
  };
  dataFormatConverter: {
    inputValue: string;
    outputValue: string;
    inputFormat: string;
    outputFormat: string;
  };
  jwtParse: {
    jwtToken: string;
    headerJson: string;
    payloadJson: string;
    encodeHeaderJson: string;
    encodePayloadJson: string;
    secret: string;
    isTokenValid: boolean | null;
    validationMessage: string;
    selectedAlgorithm: string;
  };
  jsonKeyNaming: {
    inputValue: string;
    outputValue: string;
    activeFormat: NamingFormat | null;
  };
  encodingConverter: {
    encodingType: EncodingType;
    options: EncodingOptions;
    plainText: string;
    encodedText: string;
  };
}

export interface EditorSettings {
  fontSize: number;
  language: string;
  languageMode: LanguageMode;
  filename?: string;
  indentSize: number;
  indentMode?: "auto" | "manual";
  insertSpaces?: boolean;
  timestampDecoratorsEnabled?: boolean;
  base64DecoratorsEnabled?: boolean;
  unicodeDecoratorsEnabled?: boolean;
  urlDecoratorsEnabled?: boolean;
  imageDecoratorsEnabled?: boolean;
}
interface TabBase {
  key: string;
  uuid: string;
  title: string;
  autoNamed?: boolean;
  content: string;
  byteLength: number;
  revision: number;
  diffModifiedValue?: string;
  diffRevision?: number;
  view: DocumentView;
  closable: boolean;
  history: TabHistoryItem[];
  editorSettings: EditorSettings;
  extraData?: Record<string, unknown>;
  updatedAt: number;
  toolState: Record<string, ToolStateValue>;
  source?: { key: string; revision: number; title: string };
}
export type TabItem = TabBase &
  (
    | { kind: "document" }
    | { kind: "toolbox" }
    | { kind: "tool"; toolId: ToolId }
  );
export type TabKind = TabItem["kind"];
interface TabStore {
  tabs: TabItem[];
  activeTabKey: string;
  nextKey: number;
  hydrated: boolean;
  restoreFailed: boolean;
  saveStatus: "saved" | "saving" | "error";
  storageError: string | null;
  activeTab: () => TabItem;
  getTabByKey: (key: string) => TabItem | undefined;
  initTab: () => void;
  addTab: (
    title?: string,
    content?: string,
    extraData?: Record<string, unknown>,
    editorSettings?: Partial<EditorSettings>,
  ) => string;
  openToolboxTab: () => string;
  addToolTab: (tool: Tool) => string;
  setTabContent: (key: string, content: string) => void;
  updateTabContent: (
    key: string,
    content: string,
    changes?: readonly TextChange[],
  ) => void;
  setTabModifiedValue: (key: string, content: string) => void;
  setView: (key: string, view: DocumentView) => void;
  setToolState: (key: string, name: string, value: ToolStateValue) => void;
  syncTabStore: () => Promise<void>;
  closeTab: (key: string) => void;
  setActiveTab: (key: string) => void;
  renameTab: (key: string, title: string) => void;
  applyAutoTabTitle: (
    key: string,
    title: string,
    expectedRevision?: number,
  ) => boolean;
  closeOtherTabs: (key: string) => string[];
  closeLeftTabs: (key: string) => string[];
  closeRightTabs: (key: string) => string[];
  closeAllTabs: () => string[];
  updateEditorSettings: (
    key: string,
    settings: Partial<EditorSettings>,
  ) => void;
  addTabHistory: (key: string) => void;
  restoreTabHistory: (key: string, historyKey: string) => void;
  deleteTabHistory: (key: string, historyKey: string) => void;
  clearTabHistory: (key: string) => void;
  clearUserData: () => Promise<void>;
}
const db = localforage.createInstance({
  name: "datamorph",
  storeName: "workspace_v2",
});
const legacy = localforage.createInstance({
  name: "datamorph",
  storeName: "store",
});
const windowId = generateUUID();
const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("datamorph-workspace-v2")
    : null;
let hydration: Promise<void> | undefined;
let remote = false;
let resetting = false;
export function isTabStoreRemoteSync(): boolean {
  return remote;
}
let timer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> = Promise.resolve();
const dirty = new Set<string>();
const removed = new Set<string>();
const saved = new Map<string, TabItem>();
const pendingBroadcasts = new Map<
  string,
  { tab: TabItem; baseRevision: number }
>();
let broadcastTimer: ReturnType<typeof setTimeout> | undefined;
function flushBroadcasts() {
  clearTimeout(broadcastTimer);
  if (useSettingsStore.getState().persistentDataEnabled)
    for (const { tab, baseRevision } of pendingBroadcasts.values())
      channel?.postMessage({
        windowId,
        type: "update",
        tab: { ...tab, history: undefined },
        baseRevision,
      });
  pendingBroadcasts.clear();
}
function queueBroadcast(tab: TabItem, baseRevision: number) {
  pendingBroadcasts.set(tab.key, {
    tab,
    baseRevision: pendingBroadcasts.get(tab.key)?.baseRevision ?? baseRevision,
  });
  clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(flushBroadcasts, 250);
}
const historyTimers = new Map<string, ReturnType<typeof setTimeout>>();
function makeTab(
  title?: string,
  content = "",
  extraData?: Record<string, unknown>,
  defaultTitle = UNTITLED_DOCUMENT_NAME,
): TabItem {
  const id = generateUUID();
  const explicitTitle = title?.trim() || undefined;
  return {
    kind: "document",
    key: id,
    uuid: id,
    title: explicitTitle ?? defaultTitle,
    autoNamed: false,
    content,
    byteLength: new TextEncoder().encode(content).byteLength,
    revision: 1,
    view: "code",
    closable: true,
    history: [],
    toolState: {},
    updatedAt: Date.now(),
    extraData,
    editorSettings: {
      fontSize: 14,
      language: "json",
      languageMode: "auto",
      filename: explicitTitle,
      indentSize: useSettingsStore.getState().defaultIndentSize,
      indentMode: "auto",
      insertSpaces: true,
      timestampDecoratorsEnabled: true,
      base64DecoratorsEnabled: true,
      unicodeDecoratorsEnabled: true,
      urlDecoratorsEnabled: true,
      imageDecoratorsEnabled: true,
    },
  };
}
function patch(key: string, update: (tab: TabItem) => TabItem) {
  if (isWorkspaceLocked()) return;
  useTabStore.setState((s) => {
    const current = s.tabs.find((t) => t.key === key);
    if (!current) return s;
    const next = update(current);
    return next === current
      ? s
      : { tabs: s.tabs.map((t) => (t.key === key ? next : t)) };
  });
}
function recordHistory(key: string) {
  if (isWorkspaceLocked()) return;
  const tab = useTabStore.getState().getTabByKey(key);
  if (
    !tab ||
    tab.kind !== "document" ||
    tab.history[0]?.content === tab.content
  )
    return;
  const snapshot = {
    key: generateUUID(),
    timestamp: Date.now(),
    title: tab.title,
    content: tab.content,
    revision: tab.revision,
    monacoVersion: tab.revision,
  };
  patch(key, (t) => ({
    ...t,
    history: retainHistory([snapshot, ...t.history]),
  }));
  const snapshots = useTabStore
    .getState()
    .tabs.flatMap((t) => t.history)
    .sort((a, b) => b.timestamp - a.timestamp);
  let bytes = 0;
  const keep = new Set<string>();
  for (const h of snapshots) {
    const size = snapshotBytes(h);
    if (bytes + size <= HISTORY_BYTE_BUDGET) {
      keep.add(h.key);
      bytes += size;
    }
  }
  useTabStore.setState((s) => ({
    tabs: s.tabs.map((t) =>
      t.history.some((h) => !keep.has(h.key))
        ? { ...t, history: t.history.filter((h) => keep.has(h.key)) }
        : t,
    ),
  }));
}
function updateContent(
  key: string,
  content: string,
  changes?: readonly TextChange[],
) {
  if (isWorkspaceLocked()) return;
  const tab = useTabStore.getState().getTabByKey(key);
  if (!tab || tab.content === content) return;
  const encoder = new TextEncoder();
  // Partial surrogate edits can change UTF-8 width across the edit boundary.
  const touchesSurrogate = changes?.some((change) =>
    /[\uD800-\uDFFF]/.test(
      change.text.slice(0, 1) +
        change.text.slice(-1) +
        tab.content.slice(
          Math.max(0, change.rangeOffset - 1),
          change.rangeOffset + 1,
        ) +
        tab.content.slice(
          Math.max(0, change.rangeOffset + change.rangeLength - 1),
          change.rangeOffset + change.rangeLength + 1,
        ),
    ),
  );
  const byteLength =
    changes && !touchesSurrogate && tab.byteLength !== undefined
      ? tab.byteLength +
        changes.reduce(
          (delta, change) =>
            delta +
            encoder.encode(change.text).byteLength -
            encoder.encode(
              tab.content.slice(
                change.rangeOffset,
                change.rangeOffset + change.rangeLength,
              ),
            ).byteLength,
          0,
        )
      : encoder.encode(content).byteLength;
  if (!historyTimers.has(key)) recordHistory(key);
  patch(key, (t) => ({
    ...t,
    content,
    byteLength,
    revision: t.revision + 1,
    updatedAt: Date.now(),
  }));
  clearTimeout(historyTimers.get(key));
  historyTimers.set(
    key,
    setTimeout(() => {
      historyTimers.delete(key);
      recordHistory(key);
    }, 1000),
  );
}
function closeKeys(keys: string[]) {
  if (isWorkspaceLocked()) return [];
  const store = useTabStore.getState();
  for (const key of keys) {
    clearTimeout(historyTimers.get(key));
    historyTimers.delete(key);
    if (typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent("datamorph:close-model", { detail: key }),
      );
  }
  let tabs = store.tabs.filter((t) => !keys.includes(t.key));
  const resetToFirst = !tabs.length;
  if (resetToFirst)
    tabs = [makeTab(undefined, "", undefined, formatDefaultTabName(1))];
  const index = store.tabs.findIndex((t) => t.key === store.activeTabKey);
  useTabStore.setState({
    tabs,
    nextKey: resetToFirst ? 2 : nextDefaultTabNumber(tabs, store.nextKey),
    activeTabKey: tabs.some((t) => t.key === store.activeTabKey)
      ? store.activeTabKey
      : tabs[Math.max(0, Math.min(index, tabs.length - 1))].key,
  });
  return keys;
}
function unwrap<T>(value: unknown): T | null {
  return value && typeof value === "object" && "data" in value
    ? (value as { data: T }).data
    : (value as T | null);
}
function normalize(
  raw: Partial<TabItem> & {
    monacoVersion?: number;
    vanilla?: { text?: string };
    vanillaVersion?: number;
  },
  fallbackDefaultTitle = UNTITLED_DOCUMENT_NAME,
): TabItem {
  const isDefaultTitle =
    !raw.editorSettings?.filename &&
    !raw.autoNamed &&
    isDefaultDocumentName(raw.title);
  const preservedDefaultTitle =
    isDefaultTitle && parseDefaultTabNumber(raw.title) !== null
      ? raw.title!.trim()
      : fallbackDefaultTitle;
  const tab = makeTab(
    isDefaultTitle ? undefined : raw.title,
    (raw.vanillaVersion || 0) > (raw.monacoVersion || 0)
      ? (raw.vanilla?.text ?? raw.content ?? "")
      : (raw.content ?? raw.vanilla?.text ?? ""),
    raw.extraData,
    preservedDefaultTitle,
  );
  const kind =
    raw.kind === "tool" || raw.kind === "toolbox" ? raw.kind : "document";
  const filename =
    raw.editorSettings?.filename ||
    (!raw.autoNamed && !isDefaultDocumentName(raw.title)
      ? raw.title
      : undefined);
  return {
    ...tab,
    kind,
    autoNamed: Boolean(raw.autoNamed && !filename),
    diffModifiedValue: raw.diffModifiedValue,
    diffRevision: raw.diffRevision,
    source: raw.source,
    updatedAt: raw.updatedAt || Date.now(),
    key: raw.key || tab.key,
    uuid: raw.uuid || tab.uuid,
    revision: raw.revision || raw.monacoVersion || 1,
    view: raw.view || "code",
    toolState: raw.toolState || {},
    editorSettings: {
      ...tab.editorSettings,
      ...raw.editorSettings,
      languageMode:
        raw.editorSettings?.languageMode ||
        (raw.editorSettings?.language && raw.editorSettings.language !== "json"
          ? "manual"
          : "auto"),
      filename,
    },
    history: retainHistory(
      (raw.history || [])
        .filter(
          (h) =>
            typeof h.content === "string" &&
            !(h as TabHistoryItem & { truncated?: boolean }).truncated,
        )
        .map((h) => ({ ...h, revision: h.revision || h.monacoVersion || 1 })),
    ),
    ...(kind === "tool"
      ? {
          toolId: (raw.extraData?.toolId ||
            ("toolId" in raw ? raw.toolId : undefined)) as ToolId,
        }
      : {}),
  } as TabItem;
}
export const useTabStore = create<TabStore>((set, get) => ({
  tabs: [],
  activeTabKey: "",
  nextKey: 1,
  hydrated: false,
  restoreFailed: false,
  saveStatus: "saved",
  storageError: null,
  activeTab: () => get().getTabByKey(get().activeTabKey) || get().tabs[0],
  getTabByKey: (key) => get().tabs.find((t) => t.key === key),
  initTab: () => {
    const tab = makeTab(undefined, "", undefined, formatDefaultTabName(1));
    set({ tabs: [tab], activeTabKey: tab.key, nextKey: 2 });
  },
  addTab: (title, content, extraData, editorSettings) => {
    if (isWorkspaceLocked()) return "";
    const explicitTitle = title?.trim() || undefined;
    let createdKey = "";
    set((s) => {
      const index = explicitTitle
        ? undefined
        : nextDefaultTabNumber(s.tabs, s.nextKey);
      const baseTab = makeTab(
        explicitTitle,
        content,
        extraData,
        index !== undefined ? formatDefaultTabName(index) : undefined,
      );
      const tab = editorSettings
        ? {
            ...baseTab,
            editorSettings: { ...baseTab.editorSettings, ...editorSettings },
          }
        : baseTab;
      createdKey = tab.key;
      const tabs = [...s.tabs, tab];
      return {
        tabs,
        activeTabKey: tab.key,
        nextKey:
          index !== undefined
            ? index + 1
            : nextDefaultTabNumber(tabs, s.nextKey),
      };
    });
    return createdKey;
  },
  openToolboxTab: () => {
    if (isWorkspaceLocked()) return "";
    const source = get().activeTab();
    const existing = get().tabs.find((t) => t.kind === "toolbox");
    if (existing) {
      if (source?.kind === "document")
        patch(existing.key, (t) => ({
          ...t,
          source: {
            key: source.key,
            revision: source.revision,
            title: source.title,
          },
          content: source.content,
        }));
      set({ activeTabKey: existing.key });
      return existing.key;
    }
    const tab = {
      ...makeTab("工具箱"),
      kind: "toolbox" as const,
      ...(source?.kind === "document"
        ? {
            source: {
              key: source.key,
              revision: source.revision,
              title: source.title,
            },
            content: source.content,
          }
        : {}),
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabKey: tab.key }));
    return tab.key;
  },
  addToolTab: (tool) => {
    if (isWorkspaceLocked()) return "";
    const active = get().activeTab();
    const current =
      active?.kind === "toolbox"
        ? get().getTabByKey(active.source?.key || "")
        : active;
    const source =
      current?.kind === "document"
        ? { key: current.key, revision: current.revision, title: current.title }
        : undefined;
    const tab: TabItem = {
      ...makeTab(
        tool.name,
        current?.kind === "document" ? current.content : "",
      ),
      kind: "tool",
      toolId: tool.id as ToolId,
      source,
      extraData: { toolId: tool.id, toolIcon: tool.icon, toolPath: tool.path },
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabKey: tab.key }));
    return tab.key;
  },
  setTabContent: updateContent,
  updateTabContent: updateContent,
  setTabModifiedValue: (key, content) =>
    patch(key, (t) =>
      t.diffModifiedValue === content
        ? t
        : {
            ...t,
            diffModifiedValue: content,
            diffRevision: (t.diffRevision || 0) + 1,
            updatedAt: Date.now(),
          },
    ),
  setView: (key, view) =>
    patch(key, (t) =>
      t.view === view ||
      (isJsonView(view) && !supportsJsonOperations(t.editorSettings.language))
        ? t
        : { ...t, view },
    ),
  setToolState: (key, name, value) =>
    patch(key, (t) =>
      Object.is(t.toolState[name], value)
        ? t
        : { ...t, toolState: { ...t.toolState, [name]: value } },
    ),
  setActiveTab: (key) => {
    if (!isWorkspaceLocked() && get().getTabByKey(key))
      set({ activeTabKey: key });
  },
  renameTab: (key, title) => {
    const trimmed = title.trim();
    if (trimmed)
      patch(key, (t) => ({
        ...t,
        title: trimmed,
        autoNamed: false,
        editorSettings: { ...t.editorSettings, filename: trimmed },
      }));
  },
  applyAutoTabTitle: (key, title, expectedRevision) => {
    const trimmed = title.trim();
    if (!trimmed || isDefaultDocumentName(trimmed)) return false;
    let applied = false;
    patch(key, (t) => {
      if (
        t.kind !== "document" ||
        t.editorSettings.filename ||
        t.autoNamed ||
        !isDefaultDocumentName(t.title) ||
        !t.content.trim() ||
        (expectedRevision !== undefined && t.revision !== expectedRevision)
      ) {
        return t;
      }
      applied = true;
      return {
        ...t,
        title: trimmed,
        autoNamed: true,
      };
    });
    return applied;
  },
  closeTab: (key) => {
    closeKeys([key]);
  },
  closeAllTabs: () => closeKeys(get().tabs.map((t) => t.key)),
  closeOtherTabs: (key) =>
    closeKeys(
      get()
        .tabs.filter((t) => t.key !== key)
        .map((t) => t.key),
    ),
  closeLeftTabs: (key) =>
    closeKeys(
      get()
        .tabs.slice(
          0,
          get().tabs.findIndex((t) => t.key === key),
        )
        .map((t) => t.key),
    ),
  closeRightTabs: (key) =>
    closeKeys(
      get()
        .tabs.slice(get().tabs.findIndex((t) => t.key === key) + 1)
        .map((t) => t.key),
    ),
  updateEditorSettings: (key, settings) =>
    patch(key, (t) =>
      Object.entries(settings).every(
        ([k, v]) => t.editorSettings[k as keyof EditorSettings] === v,
      )
        ? t
        : {
            ...t,
            editorSettings: { ...t.editorSettings, ...settings },
            view:
              settings.language &&
              !supportsJsonOperations(settings.language) &&
              isJsonView(t.view)
                ? "code"
                : t.view,
          },
    ),
  addTabHistory: recordHistory,
  restoreTabHistory: (key, id) => {
    const h = get()
      .getTabByKey(key)
      ?.history.find((h) => h.key === id);
    if (h && h.content !== get().getTabByKey(key)?.content) {
      // A restore can happen before the pending edit snapshot is saved.
      recordHistory(key);
      updateContent(key, h.content);
    }
  },
  deleteTabHistory: (key, id) =>
    patch(key, (t) => ({
      ...t,
      history: t.history.filter((h) => h.key !== id),
    })),
  clearTabHistory: (key) => {
    clearTimeout(historyTimers.get(key));
    historyTimers.delete(key);
    patch(key, (t) => ({ ...t, history: [] }));
  },
  clearUserData: async () => {
    if (isWorkspaceLocked()) return;
    resetting = true;
    clearTimeout(broadcastTimer);
    pendingBroadcasts.clear();
    try {
      clearTimeout(timer);
      historyTimers.forEach(clearTimeout);
      historyTimers.clear();
      await writing;
      for (const tab of get().tabs)
        if (typeof window !== "undefined")
          window.dispatchEvent(
            new CustomEvent("datamorph:close-model", { detail: tab.key }),
          );
      await db.clear();
      saved.clear();
      await Promise.all(
        ["tabs", "tabs_active_key", "tabs_next_key"].map((k) =>
          legacy.removeItem(k),
        ),
      );
      dirty.clear();
      removed.clear();
      get().initTab();
      set({ restoreFailed: false });
    } finally {
      resetting = false;
    }
    dirty.add(get().activeTabKey);
    await flushTabStore();
  },
  syncTabStore: () => {
    if (hydration) return hydration;
    if (get().hydrated && !get().restoreFailed) return Promise.resolve();
    hydration = (async () => {
      try {
        await useSettingsStore.getState().syncSettingsStore();
        if (!useSettingsStore.getState().persistentDataEnabled) {
          if (!get().tabs.length) get().initTab();
          set({
            hydrated: true,
            restoreFailed: false,
            saveStatus: "saved",
            storageError: null,
          });
          return;
        }
        let tabs: TabItem[] = [];
        const keys = await db.keys();
        for (const key of keys.filter((k) => k.startsWith("document:"))) {
          const document = await db.getItem<TabItem>(key);
          const metadata =
            document &&
            (await db.getItem<Partial<TabItem>>("metadata:" + document.key));
          const raw = document && {
            ...document,
            ...metadata,
            content: document.content,
            revision: document.revision,
          };
          if (raw) {
            const history = await db.getItem<TabHistoryItem[]>(
              "history:" + raw.key,
            );
            tabs.push(normalize({ ...raw, history: history || [] }, ""));
          }
        }
        let meta = await db.getItem<{
          activeTabKey: string;
          order: string[];
          nextKey?: number;
        }>("workspace");
        if (!keys.includes("schema")) {
          const old = unwrap<TabItem[]>(await legacy.getItem("tabs"));
          if (old?.length) tabs = old.map((item) => normalize(item, ""));
          if (!meta && old?.length) {
            const activeTabKey = unwrap<string>(
              await legacy.getItem("tabs_active_key"),
            );
            meta = {
              activeTabKey: activeTabKey || tabs[0].key,
              order: tabs.map((t) => t.key),
            };
          }
          tabs = assignMissingDefaultTabNames(tabs);
          if (tabs.length) {
            for (const t of tabs) {
              const { history, ...document } = t;
              await db.setItem("document:" + t.key, document);
              await db.setItem("history:" + t.key, history);
            }
          }
          await db.setItem("schema", 2);
        }
        if (meta?.order)
          tabs.sort(
            (a, b) => meta.order.indexOf(a.key) - meta.order.indexOf(b.key),
          );
        // A readable workspace can still be recovered after editing in the
        // fallback workspace. Keep those drafts alongside the recovered tabs.
        const fallback = get();
        const drafts = fallback.restoreFailed
          ? fallback.tabs.filter(
              (tab) =>
                tab.kind !== "document" ||
                tab.editorSettings.filename ||
                tab.content ||
                tab.diffModifiedValue ||
                tab.history.length ||
                Object.keys(tab.toolState).length,
            )
          : [];
        tabs.push(...drafts);
        tabs = tabs.length
          ? assignMissingDefaultTabNames(tabs)
          : [makeTab(undefined, "", undefined, formatDefaultTabName(1))];
        set({
          tabs,
          nextKey: nextDefaultTabNumber(tabs, meta?.nextKey || 1),
          activeTabKey: drafts.some((tab) => tab.key === fallback.activeTabKey)
            ? fallback.activeTabKey
            : tabs.some((t) => t.key === meta?.activeTabKey)
              ? meta!.activeTabKey
              : tabs[0].key,
          hydrated: true,
          restoreFailed: false,
        });
        for (const tab of tabs) dirty.add(tab.key);
        await flushTabStore();
      } catch (error) {
        if (!get().tabs.length) get().initTab();
        set({
          hydrated: true,
          restoreFailed: true,
          saveStatus: "error",
          storageError: t("无法恢复本地数据，旧数据已保留。") + String(error),
        });
      }
    })().finally(() => {
      hydration = undefined;
    });
    return hydration;
  },
}));
export async function flushTabStore({
  throwOnError = false,
} = {}): Promise<void> {
  clearTimeout(timer);
  if (useTabStore.getState().restoreFailed || resetting) {
    if (throwOnError) throw new Error("Workspace is unavailable for saving");
    return;
  }
  flushBroadcasts();
  if (!useSettingsStore.getState().persistentDataEnabled) return;
  const attempt = writing.then(async () => {
    const state = useTabStore.getState();
    if (
      !state.hydrated ||
      state.restoreFailed ||
      resetting ||
      !useSettingsStore.getState().persistentDataEnabled
    ) {
      if (
        throwOnError &&
        (!state.hydrated || state.restoreFailed || resetting)
      ) {
        throw new Error("Workspace is unavailable for saving");
      }
      return;
    }
    const keys = [...dirty];
    const deletes = [...removed];
    dirty.clear();
    removed.clear();
    const tabs = keys
      .map((key) => state.getTabByKey(key))
      .filter((t): t is TabItem => !!t);
    const meta = {
      activeTabKey: state.activeTabKey,
      order: state.tabs.map((t) => t.key),
      nextKey: state.nextKey,
    };
    useTabStore.setState({ saveStatus: "saving" });
    try {
      for (const tab of tabs) {
        const previous = saved.get(tab.key);
        const { history, content, revision, updatedAt, ...metadata } = tab;
        if (
          !previous ||
          previous.content !== content ||
          previous.revision !== revision
        )
          await db.setItem("document:" + tab.key, {
            key: tab.key,
            content,
            revision,
            updatedAt,
          });
        if (!previous || previous.history !== history)
          await db.setItem("history:" + tab.key, history);
        await db.setItem("metadata:" + tab.key, metadata);
        saved.set(tab.key, tab);
      }
      for (const key of deletes) {
        await db.removeItem("document:" + key);
        await db.removeItem("history:" + key);
        await db.removeItem("metadata:" + key);
        saved.delete(key);
      }
      await db.setItem("workspace", meta);
      useTabStore.setState({
        saveStatus: dirty.size ? "saving" : "saved",
        storageError: null,
      });
    } catch (error) {
      keys.forEach((k) => dirty.add(k));
      deletes.forEach((k) => removed.add(k));
      useTabStore.setState({
        saveStatus: "error",
        storageError: String(error),
      });
      throw error;
    }
    const latest = useTabStore.getState();
    if (
      throwOnError &&
      (dirty.size || removed.size || latest.activeTabKey !== meta.activeTabKey)
    ) {
      throw new Error("Workspace changed while saving");
    }
  });
  writing = attempt.catch(() => {});
  await (throwOnError ? attempt : writing);
}
useTabStore.subscribe((state, previous) => {
  if (resetting || remote) return;
  let changed = false;
  for (const tab of state.tabs) {
    const old = previous.tabs.find((t) => t.key === tab.key);
    if (old !== tab) {
      dirty.add(tab.key);
      changed = true;
      if (
        state.hydrated &&
        !state.restoreFailed &&
        useSettingsStore.getState().persistentDataEnabled
      )
        queueBroadcast(tab, old?.revision || 0);
    }
  }
  for (const old of previous.tabs) {
    if (!state.tabs.some((t) => t.key === old.key)) {
      pendingBroadcasts.delete(old.key);
      removed.add(old.key);
      changed = true;
      if (
        state.hydrated &&
        !state.restoreFailed &&
        useSettingsStore.getState().persistentDataEnabled
      )
        channel?.postMessage({ windowId, type: "close", key: old.key });
    }
  }
  if (
    (changed || state.activeTabKey !== previous.activeTabKey) &&
    state.hydrated &&
    !state.restoreFailed
  ) {
    if (
      useSettingsStore.getState().persistentDataEnabled &&
      state.saveStatus !== "saving"
    )
      useTabStore.setState({ saveStatus: "saving" });
    clearTimeout(timer);
    timer = setTimeout(() => void flushTabStore(), 600);
  }
});
if (channel)
  channel.onmessage = (event) => {
    const message = event.data;
    if (
      message.windowId === windowId ||
      isWorkspaceLocked() ||
      useTabStore.getState().restoreFailed ||
      !useSettingsStore.getState().persistentDataEnabled
    )
      return;
    remote = true;
    try {
      if (message.type === "update") {
        const incoming = normalize(message.tab);
        const state = useTabStore.getState();
        const current = state.getTabByKey(incoming.key);
        if (
          current &&
          current.revision !== message.baseRevision &&
          current.content !== incoming.content
        ) {
          const conflict = {
            ...incoming,
            key: generateUUID(),
            uuid: generateUUID(),
            title: incoming.title + " · 冲突副本",
          };
          remote = false;
          useTabStore.setState({ tabs: [...state.tabs, conflict] });
        } else if (!current) {
          const tabs = [...state.tabs, incoming];
          saved.set(incoming.key, incoming);
          useTabStore.setState({
            tabs,
            nextKey: nextDefaultTabNumber(tabs, state.nextKey),
          });
        } else {
          const merged = { ...incoming, history: current.history };
          saved.set(current.key, merged);
          patch(current.key, () => merged);
          const next = nextDefaultTabNumber([incoming], state.nextKey);
          if (next > state.nextKey) useTabStore.setState({ nextKey: next });
        }
      } else if (message.type === "close") {
        saved.delete(message.key);
        closeKeys([message.key]);
      }
    } finally {
      remote = false;
    }
  };
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => void flushTabStore());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushTabStore();
  });
}

useSettingsStore.subscribe((state, previous) => {
  if (
    state.persistentDataEnabled &&
    !previous.persistentDataEnabled &&
    useTabStore.getState().hydrated
  ) {
    for (const tab of useTabStore.getState().tabs) dirty.add(tab.key);
    void flushTabStore();
  }
});
export async function downloadRecoveryData() {
  const data: Record<string, unknown> = {};
  for (const key of await legacy.keys()) data[key] = await legacy.getItem(key);
  saveFile(
    "datamorph-recovery.json",
    new Blob([JSON.stringify(data)], { type: "application/json" }),
  );
}
