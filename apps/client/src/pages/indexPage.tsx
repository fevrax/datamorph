import type { GetServerInfoResponse } from "@datamorph/api";
import { ShareDialog } from "@/features/share/ShareDialogs";
import { probeShareSite } from "@/features/share/shareClient";
import { shareSite } from "@/features/share/serverUrl";
import { saveFile } from "@/platform";
import { errorText } from "@/i18n/diagnostics";
import { t } from "@/i18n";
import { useLocale } from "@/i18n/useLocale";
import type { TextChange } from "@/store/useTabStore";
import { getTabDisplayTitle, useTabMetadata } from "@/store/useTabMetadata";
import {
  DocumentActions,
  type DocumentAction,
} from "@/components/workspace/DocumentActions";
import { DiffPreview } from "@/components/workspace/DiffPreview";
import { WorkspaceWelcome } from "@/components/workspace/WorkspaceWelcome";
import { useSettingsStore } from "@/store/useSettingsStore";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTheme } from "next-themes";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  Braces,
  Network,
  Table2,
  Columns2,
  Columns3,
  WandSparkles,
  Copy,
  Download,
  Minimize2,
  ArrowDownAZ,
  ArrowUpAZ,
  ListOrdered,
  CodeXml,
  TextQuote,
  MessageSquareOff,
  Trash2,
  History,
  Sparkles,
  Share2,
  X,
  Upload,
} from "lucide-react";
import {
  Button,
  Modal,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Select,
  SelectItem,
  Spinner,
} from "@/components/ui";
import DynamicTabs, {
  importFiles,
  type DynamicTabsRef,
} from "@/components/dynamicTabs/DynamicTabs";
import MonacoDataEditor, {
  type MonacoDataEditorRef,
} from "@/components/monacoEditor/MonacoDataEditor";
import MonacoDiffEditor, {
  type MonacoDiffEditorRef,
} from "@/components/monacoEditor/MonacoDiffEditor";
import { MonacoDiffEditorEditorType as Side } from "@/components/monacoEditor/monacoEntity";
import LanguageSelector from "@/components/monacoEditor/LanguageSelector";
import {
  useTabStore,
  downloadRecoveryData,
  type DocumentView,
} from "@/store/useTabStore";
import { useToolboxStore } from "@/store/useToolboxStore";
import { useMonacoInit } from "@/components/monacoEditor/useMonacoInit";
import { getToolComponent } from "@/pages/tools/toolRegistry";
import { ToolContext } from "@/components/workspace/ToolContext";
import TabHistoryModal from "@/components/tabHistory/TabHistoryModal";
import { runJsonTask, cancelJsonTask, type TaskResult } from "@/workers/client";
import type { JsonTask } from "@/workers/jsonTasks";
import type { JsonTableViewRef } from "@/components/jsonTable/JsonTableView";
import { stringifyJson } from "@/utils/json";
import clipboard from "@/utils/clipboard";
import toast from "@/utils/toast";
import { useDelayedVisibility } from "@/hooks/useDelayedVisibility";
import {
  DATA_FORMATS,
  documentDownloadName,
  supportsJsonOperations,
  supportsFieldSort,
  supportsFormatting,
} from "@/utils/dataFormats";
const TreeEditor = lazy(
  () => import("@/components/vanillaJsonEditor/VanillaJsonEditor"),
);
const TableView = lazy(() => import("@/components/jsonTable/JsonTableView"));
const ColumnView = lazy(() => import("@/components/workspace/JsonColumnView"));
const Toolbox = lazy(() => import("@/pages/toolboxPage"));
const onTabSwitch = () => {};
const Loading = () => (
  <div className="flex h-full items-center justify-center">
    <Spinner label={t("正在准备工作区…")} />
  </div>
);
export function downloadText(content: string, title: string) {
  saveFile(title, new Blob([content], { type: "text/plain;charset=utf-8" }));
}
function ToolResultActions({ tabKey }: { tabKey: string }) {
  useLocale();
  const tab = useTabStore((s) => s.getTabByKey(tabKey))!;
  const [preview, setPreview] = useState(false);
  const [baseRevision, setBaseRevision] = useState<number>();
  const source = useTabStore((s) => s.getTabByKey(tab.source?.key || ""));
  const result = String(
    tab.toolState.outputValue ??
      tab.toolState.fixedValue ??
      tab.toolState.encodedText ??
      tab.toolState.jwtToken ??
      "",
  );
  const pendingResult = useRef("");
  const protoResult = tab.kind === "tool" && tab.toolId === "protoSort";
  if (!result) return null;
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-3 py-2">
        <span className="text-xs text-muted-foreground">
          {tab.source
            ? t("来源：{0}", {
                0: source ? getTabDisplayTitle(source) : tab.source.title,
              })
            : t("转换结果")}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            onPress={() => void clipboard.copy(result, t("已复制结果"))}
          >
            {t("复制结果")}
          </Button>
          <Button
            size="sm"
            onPress={() =>
              downloadText(result, protoResult ? "result.proto" : "result.txt")
            }
          >
            {t("下载")}
          </Button>
          <Button
            size="sm"
            onPress={() =>
              useTabStore
                .getState()
                .addTab(protoResult ? "result.proto" : "result.json", result)
            }
          >
            {t("新建标签")}
          </Button>
          {source && (
            <Button
              size="sm"
              color="primary"
              onPress={() => {
                pendingResult.current = result;
                setBaseRevision(source.revision);
                setPreview(true);
              }}
            >
              {t("替换来源…")}
            </Button>
          )}
        </div>
      </div>
      <Modal isOpen={preview} onClose={() => setPreview(false)} size="5xl">
        <ModalContent>
          <ModalHeader>
            {t("预览替换 ·")} {source && getTabDisplayTitle(source)}
          </ModalHeader>
          <ModalBody>
            <DiffPreview
              original={source?.content || ""}
              modified={pendingResult.current}
            />
            {(source?.revision !== baseRevision ||
              source?.revision !== tab.source?.revision) && (
              <p className="mt-2 text-sm text-warning">
                {t("来源已发生变化，请查看最新差异后再次确认。")}
              </p>
            )}
          </ModalBody>
          <ModalFooter>
            <Button onPress={() => setPreview(false)}>{t("取消")}</Button>
            <Button
              color="primary"
              isDisabled={!source}
              onPress={() => {
                if (!source) return;
                if (source.revision !== baseRevision) {
                  setBaseRevision(source.revision);
                  return;
                }
                useTabStore
                  .getState()
                  .updateTabContent(source.key, pendingResult.current);
                setPreview(false);
                toast.success(t("已更新来源文件，可通过历史恢复"));
              }}
            >
              {source?.revision !== baseRevision
                ? t("确认最新版本")
                : t("应用替换")}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}
function DocumentWorkspace({
  tabKey,
  onImportUrl,
  onImportBase64,
  onShare,
}: {
  tabKey: string;
  onImportUrl: () => void;
  onImportBase64: () => void;
  onShare?: () => void;
}) {
  useLocale();
  const tab = useTabStore((s) => s.getTabByKey(tabKey))!;
  const editor = useRef<MonacoDataEditorRef>(null);
  const diff = useRef<MonacoDiffEditorRef>(null);
  const table = useRef<JsonTableViewRef>(null);
  const [diffLanguages, setDiffLanguages] = useState({ left: "", right: "" });
  useEffect(() => {
    if (tab.view !== "diff") setDiffLanguages({ left: "", right: "" });
  }, [tab.view]);
  const [history, setHistory] = useState(false);
  const [settingsTarget, setSettingsTarget] = useState<HTMLSpanElement | null>(
    null,
  );
  const [statusTarget, setStatusTarget] = useState<HTMLSpanElement | null>(
    null,
  );
  const [languageTarget, setLanguageTarget] = useState<HTMLSpanElement | null>(
    null,
  );
  const [indentationTarget, setIndentationTarget] =
    useState<HTMLSpanElement | null>(null);
  const [busy, setBusy] = useState(false);
  const welcome = !tab.content;
  const showBusy = useDelayedVisibility(busy);
  const [validation, setValidation] = useState<TaskResult>({});
  const [compare, setCompare] = useState(false);
  const [other, setOther] = useState("blank");
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === "dark" ? "vs-dark" : "vs-light";
  const store = useTabStore.getState();
  const view = tab.view;
  const jsonSupported = supportsJsonOperations(tab.editorSettings.language);
  const formatSupported = supportsFormatting(tab.editorSettings.language);
  const leftSortSupported = supportsFieldSort(diffLanguages.left);
  const rightSortSupported = supportsFieldSort(diffLanguages.right);
  const diffSortItems = (
    [
      [
        Side.all,
        "asc",
        t("双栏字段升序"),
        ArrowDownAZ,
        leftSortSupported && rightSortSupported,
      ],
      [
        Side.all,
        "desc",
        t("双栏字段降序"),
        ArrowUpAZ,
        leftSortSupported && rightSortSupported,
      ],
      [Side.left, "asc", t("左边字段升序"), ArrowDownAZ, leftSortSupported],
      [Side.left, "desc", t("左边字段降序"), ArrowUpAZ, leftSortSupported],
      [Side.right, "asc", t("右边字段升序"), ArrowDownAZ, rightSortSupported],
      [Side.right, "desc", t("右边字段降序"), ArrowUpAZ, rightSortSupported],
    ] as const
  )
    .filter(([, , , , supported]) => supported)
    .map(([side, direction, label, icon]) => ({
      key: side + "-" + direction,
      label,
      icon,
      onPress: () => diff.current?.fieldSort(side, direction),
    }));
  const treeContent = useMemo(() => ({ text: tab.content }), [tab.content]);
  const fileBytes = tab.byteLength;
  const persistence = useSettingsStore((s) => s.persistentDataEnabled);
  const saveStatus = useTabStore((s) => s.saveStatus);
  const storageError = useTabStore((s) => s.storageError);
  const files = useTabMetadata();
  const viewList: [DocumentView, string, typeof Braces][] = [
    ["code", t("编辑"), Braces],
    ["tree", t("树形"), Network],
    ["table", t("表格"), Table2],
    ["columns", t("栏列"), Columns3],
  ];
  const update = useCallback(
    (content: string, changes?: readonly TextChange[]) =>
      useTabStore.getState().updateTabContent(tab.key, content, changes),
    [tab.key],
  );
  useEffect(() => {
    const scope = "validate:" + tab.key;
    const revision = tab.revision;
    const validatingLanguage = tab.editorSettings.language;
    setValidation({});
    if (!jsonSupported) return () => cancelJsonTask(scope);
    const timer = setTimeout(
      () => {
        void runJsonTask(scope, {
          action: "validate",
          content: tab.content,
          language: tab.editorSettings.language,
        })
          .then((result) => {
            if (
              useTabStore.getState().getTabByKey(tab.key)?.revision ===
                revision &&
              useTabStore.getState().getTabByKey(tab.key)?.editorSettings
                .language === validatingLanguage
            )
              setValidation(result);
          })
          .catch(() => {});
      },
      tab.content.length > 1_000_000 ? 1000 : 400,
    );
    return () => {
      clearTimeout(timer);
      cancelJsonTask(scope);
    };
  }, [tab.content, tab.revision, tab.key, tab.editorSettings.language]);
  useEffect(() => {
    return () => cancelJsonTask("action:" + tab.key);
  }, [tab.key, view]);
  async function action(
    action: JsonTask | "renumber-proto",
    direction?: "asc" | "desc",
  ) {
    const language = tab.editorSettings.language;
    if (action === "renumber-proto" ? language !== "proto" : !jsonSupported)
      return;
    const revision = tab.revision;
    setBusy(true);
    try {
      const result = await runJsonTask("action:" + tab.key, {
        action,
        content: tab.content,
        indent: tab.editorSettings.indentSize,
        insertSpaces: tab.editorSettings.insertSpaces,
        language: tab.editorSettings.language,
        direction,
      });
      const current = store.getTabByKey(tab.key);
      if (
        current?.revision !== revision ||
        current?.editorSettings.language !== language
      ) {
        toast.warning(t("内容已变化，请重新执行操作"));
        return;
      }
      if (result.content !== undefined) {
        if (editor.current) editor.current.updateValue(result.content);
        else update(result.content);
      }
    } catch (error) {
      if ((error as Error).name !== "AbortError")
        toast.error(t("处理失败"), errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const tableCopy = (type?: "default" | "node" | "path") => {
    const value =
      type === "path"
        ? table.current?.getSelectedPath()
        : type === "node"
          ? stringifyJson(table.current?.getSelectedNode() ?? null)
          : tab.content;
    void clipboard.copy(value ?? "", t("已复制"));
    return true;
  };
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex max-w-full flex-wrap items-center gap-1 rounded-md bg-secondary/60 p-0.5">
          {viewList
            .filter(([id]) => id === "code" || jsonSupported)
            .map(([id, label, Icon]) => (
              <Button
                key={id}
                size="sm"
                variant="ghost"
                className={
                  view === id ? "bg-background text-primary shadow-xs" : ""
                }
                aria-pressed={view === id}
                onPress={() => store.setView(tab.key, id)}
              >
                <Icon />
                {label}
              </Button>
            ))}
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={view === "diff"}
            className={
              view === "diff" ? "bg-background text-primary shadow-xs" : ""
            }
            onPress={() => setCompare(true)}
          >
            <Columns2 />
            {t("对比")}
          </Button>
        </div>
        <DocumentActions
          endContent={
            view === "code" || view === "diff" ? (
              <span
                ref={setSettingsTarget}
                className="flex shrink-0 items-center"
              />
            ) : undefined
          }
          actions={[
            {
              key: "ai",
              label: t("AI 助手"),
              icon: Sparkles,
              onPress: () => {
                if (view === "diff") diff.current?.showAiPrompt();
                else {
                  if (view !== "code") store.setView(tab.key, "code");
                  setTimeout(() => editor.current?.showAiPrompt(), 100);
                }
              },
            },
            ...(view !== "diff" && view !== "columns" && formatSupported
              ? [
                  {
                    key: "format",
                    label: t("格式化"),
                    icon: WandSparkles,
                    disabled: busy,
                    onPress: () => {
                      if (view === "code") editor.current?.format();
                      else void action("format");
                    },
                  },
                ]
              : []),
            ...(view === "code" && tab.editorSettings.language === "proto"
              ? [
                  {
                    key: "renumber-proto",
                    label: t("重新排序编号"),
                    icon: ListOrdered,
                    disabled: busy || !tab.content.trim(),
                    onPress: () => void action("renumber-proto"),
                  },
                ]
              : []),
            ...(view !== "diff"
              ? [
                  {
                    key: "copy",
                    label: t("复制"),
                    icon: Copy,
                    onPress: () =>
                      void clipboard.copy(tab.content, t("已复制")),
                  },
                ]
              : []),
            ...(view !== "columns" && view !== "diff"
              ? [
                  {
                    key: "clear",
                    label: t("清空"),
                    icon: Trash2,
                    onPress: () => {
                      if (editor.current) {
                        editor.current.clear();
                        editor.current.focus();
                      } else update("");
                    },
                  },
                ]
              : []),
            ...(jsonSupported && view !== "columns" && view !== "diff"
              ? (
                  [
                    [t("压缩"), "compress", Minimize2],
                    [t("字段升序"), "sort", ArrowDownAZ],
                    [t("字段降序"), "sort-desc", ArrowUpAZ],
                    [t("转义"), "escape", CodeXml],
                    [t("删除转义"), "unescape", TextQuote],
                    [t("删除注释"), "comments", MessageSquareOff],
                  ] as const
                ).map(
                  ([label, key, icon]): DocumentAction => ({
                    key,
                    label,
                    icon,
                    disabled: busy,
                    onPress: () =>
                      void action(
                        key === "sort-desc" ? "sort" : key,
                        key === "sort-desc" ? "desc" : "asc",
                      ),
                  }),
                )
              : []),
            ...(view === "diff" && diffSortItems.length
              ? [
                  {
                    key: "diff-sort",
                    label: t("字段排序"),
                    icon: ArrowDownAZ,
                    items: diffSortItems,
                  },
                ]
              : []),
            ...(onShare && view !== "diff"
              ? [
                  {
                    key: "share",
                    label: t("分享"),
                    icon: Share2,
                    onPress: onShare,
                  },
                ]
              : []),
            {
              key: "download",
              label: t("下载"),
              icon: Download,
              onPress: () =>
                downloadText(
                  tab.content,
                  documentDownloadName(
                    tab.title,
                    tab.editorSettings.language,
                    tab.editorSettings.filename,
                  ),
                ),
            },
            ...(view !== "columns"
              ? [
                  {
                    key: "history",
                    label: t("历史"),
                    icon: History,
                    onPress: () => setHistory(true),
                  },
                ]
              : []),
          ]}
        />
      </div>
      {showBusy && (
        <div className="flex items-center justify-between border-b bg-accent px-3 py-1 text-xs">
          <Spinner size="sm" label={t("正在后台处理…")} />
          <Button
            size="sm"
            variant="ghost"
            onPress={() => cancelJsonTask("action:" + tab.key)}
          >
            <X />
            {t("取消")}
          </Button>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <Suspense fallback={<Loading />}>
          {view === "code" && (
            <MonacoDataEditor
              ref={editor}
              tabKey={tab.key}
              tabTitle={tab.title}
              documentId={tab.key}
              language={tab.editorSettings.language}
              languageMode={tab.editorSettings.languageMode}
              filename={tab.editorSettings.filename}
              theme={theme}
              height="100%"
              isMenu
              settingsBarTarget={settingsTarget}
              showJsonPathFilter={!welcome}
              statusBarTarget={statusTarget}
              languageBarTarget={languageTarget}
              indentationBarTarget={indentationTarget}
              onUpdateValue={update}
              onMount={() => {
                if (welcome && matchMedia("(pointer: fine)").matches)
                  editor.current?.focus();
              }}
              emptyState={
                <WorkspaceWelcome
                  onSample={(content, options) => {
                    editor.current?.updateValue(content);
                    if (options?.view) {
                      store.setView(tab.key, options.view);
                    } else {
                      editor.current?.focus();
                    }
                  }}
                  onOpenAI={() => editor.current?.showAiPrompt()}
                  onImportUrl={onImportUrl}
                  onImportBase64={onImportBase64}
                />
              }
            />
          )}
          {view === "tree" && (
            <TreeEditor
              tabKey={tab.key}
              content={treeContent}
              onUpdateValue={(value) =>
                update(
                  "text" in value
                    ? value.text
                    : stringifyJson(value.json, tab.editorSettings.indentSize),
                )
              }
            />
          )}{" "}
          {view === "table" && (
            <TableView
              ref={table}
              data={tab.content}
              onDataUpdate={update}
              onCopy={tableCopy}
            />
          )}{" "}
          {view === "columns" && (
            <ColumnView
              key={`${tab.revision}:${tab.editorSettings.language}`}
              content={tab.content}
              language={tab.editorSettings.language}
              onEdit={() => store.setView(tab.key, "code")}
            />
          )}
          {view === "diff" && (
            <MonacoDiffEditor
              ref={diff}
              settingsBarTarget={settingsTarget}
              languageBarTarget={languageTarget}
              indentationBarTarget={indentationTarget}
              tabKey={tab.key}
              tabTitle={getTabDisplayTitle(tab)}
              originalValue={tab.content}
              modifiedValue={tab.diffModifiedValue || ""}
              language={tab.editorSettings.language}
              languageMode={tab.editorSettings.languageMode}
              filename={tab.editorSettings.filename}
              theme={theme}
              onLanguagesChange={setDiffLanguages}
              onUpdateOriginalValue={update}
              onUpdateModifiedValue={(text) =>
                store.setTabModifiedValue(tab.key, text)
              }
            />
          )}
        </Suspense>
      </div>
      <div className="workbench-status">
        <div className="status-document">
          <button
            className={
              validation.error
                ? "status-validation-error"
                : tab.content
                  ? "text-success"
                  : "text-muted-foreground"
            }
            onClick={() => {
              if (validation.error) {
                const { line, column } = validation.error;
                store.setView(tab.key, "code");
                setTimeout(
                  () =>
                    window.dispatchEvent(
                      new CustomEvent("datamorph:reveal", {
                        detail: {
                          key: tab.key,
                          line,
                          column,
                        },
                      }),
                    ),
                  100,
                );
              }
            }}
          >
            {validation.error
              ? t("错误 · {0}:{1}", {
                  0: validation.error.line,
                  1: validation.error.column,
                })
              : tab.content
                ? ["json", "json5"].includes(tab.editorSettings.language)
                  ? t("✓ JSON 有效")
                  : t("{0} · 未校验", {
                      0:
                        DATA_FORMATS.find(
                          ({ id }) => id === tab.editorSettings.language,
                        )?.name ?? tab.editorSettings.language.toUpperCase(),
                    })
                : t("等待输入")}
          </button>
          <button
            type="button"
            className={storageError ? "truncate text-destructive" : "truncate"}
            title={
              storageError ||
              (persistence ? t("文档自动保存到本地") : t("仅在当前窗口保存"))
            }
            onClick={() => {
              if (storageError) void downloadRecoveryData();
            }}
          >
            {storageError
              ? t("保存失败 · 请下载备份")
              : !persistence
                ? t("仅在当前窗口保存")
                : saveStatus === "saving"
                  ? t("正在保存…")
                  : saveStatus === "saved"
                    ? t("已保存")
                    : ""}
          </button>
        </div>
        <div className="status-details">
          <span ref={setStatusTarget} className="status-cursor" />
          <span
            className="status-character-count"
            title={t("总字符数：{0}", {
              0: tab.content.length.toLocaleString(),
            })}
          >
            {tab.content.length.toLocaleString()} {t("字符")}
          </span>
          <span
            className="status-file-size"
            title={t("{0} 字节 · UTF-8", { 0: fileBytes.toLocaleString() })}
          >
            {fileBytes < 1024
              ? `${fileBytes} B`
              : fileBytes < 1048576
                ? `${(fileBytes / 1024).toFixed(1)} KB`
                : `${(fileBytes / 1048576).toFixed(1)} MB`}
          </span>
          <span key={view} ref={setLanguageTarget} className="inline-flex">
            {(view === "tree" || view === "table" || view === "columns") && (
              <LanguageSelector
                language={tab.editorSettings.language}
                languageMode={tab.editorSettings.languageMode}
                onLanguageChange={(language) =>
                  store.updateEditorSettings(tab.key, {
                    languageMode: language === "auto" ? "auto" : "manual",
                    ...(language === "auto" ? {} : { language }),
                  })
                }
              />
            )}
          </span>
          <span
            key={`indentation-${view}`}
            ref={setIndentationTarget}
            className="status-secondary inline-flex"
          >
            {(view === "tree" || view === "table") && (
              <>
                {tab.editorSettings.indentMode !== "manual" && t("自动 ·")}
                {tab.editorSettings.insertSpaces === false
                  ? t("Tab · 宽度 {0}", { 0: tab.editorSettings.indentSize })
                  : t("{0} 空格", { 0: tab.editorSettings.indentSize })}
              </>
            )}
          </span>
        </div>
      </div>
      {history && (
        <TabHistoryModal
          isOpen={history}
          onClose={() => setHistory(false)}
          documentTitle={getTabDisplayTitle(tab)}
          language={tab.editorSettings.language}
          languageMode={tab.editorSettings.languageMode}
          filename={tab.editorSettings.filename}
          currentContent={tab.content}
          historyItems={tab.history}
          onRestore={(id) => {
            store.restoreTabHistory(tab.key, id);
            toast.success(t("已恢复历史版本"));
          }}
          onOpenInNewTab={(item) => {
            const title = item.title || tab.title;
            const extension = title.lastIndexOf(".");
            store.addTab(
              extension > 0
                ? `${title.slice(0, extension)} · 历史版本${title.slice(extension)}`
                : `${title} · 历史版本`,
              item.content,
            );
            store.updateEditorSettings(useTabStore.getState().activeTabKey, {
              language: tab.editorSettings.language,
            });
          }}
          onDelete={(id) => store.deleteTabHistory(tab.key, id)}
          onClear={() => store.clearTabHistory(tab.key)}
        />
      )}
      <Modal isOpen={compare} onClose={() => setCompare(false)}>
        <ModalContent>
          <ModalHeader>{t("选择比较对象")}</ModalHeader>
          <ModalBody>
            <Select
              aria-label={t("比较对象")}
              selectedKeys={[other]}
              onChange={(e) => setOther(e.target.value)}
            >
              <SelectItem key="blank">{t("空白内容，手动粘贴")}</SelectItem>
              {files
                .filter((f) => f.kind === "document" && f.key !== tab.key)
                .map((f) => (
                  <SelectItem key={f.key}>{f.title}</SelectItem>
                ))}
            </Select>
          </ModalBody>
          <ModalFooter>
            <Button onPress={() => setCompare(false)}>{t("取消")}</Button>
            <Button
              color="primary"
              onPress={() => {
                store.setTabModifiedValue(
                  tab.key,
                  other === "blank"
                    ? tab.diffModifiedValue || ""
                    : store.getTabByKey(other)?.content || "",
                );
                store.setView(tab.key, "diff");
                setCompare(false);
              }}
            >
              {t("开始对比")}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}
export default function IndexPage() {
  useLocale();
  const ready = useMonacoInit();
  const hydrated = useTabStore((s) => s.hydrated);
  const key = useTabStore((s) => s.activeTabKey);
  useTabStore((s) => s.getTabByKey(key)?.kind);
  useTabStore((s) => {
    const tab = s.getTabByKey(key);
    return tab?.kind === "tool" ? tab.toolId : undefined;
  });
  const tab = useTabStore.getState().getTabByKey(key);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toolId } = useParams();
  const [dragging, setDragging] = useState(false);
  const tabsRef = useRef<DynamicTabsRef>(null);
  const configuredSite = useSettingsStore((state) => state.shareSite);
  const site = shareSite(configuredSite);
  const [shareInfo, setShareInfo] = useState<{
    site: string;
    info: GetServerInfoResponse;
  }>();
  const [shareTab, setShareTab] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    const probe = () =>
      void probeShareSite(site, controller.signal)
        .then((info) => {
          if (!controller.signal.aborted) setShareInfo({ site, info });
        })
        .catch(() => {
          if (!controller.signal.aborted) setShareInfo(undefined);
        });
    probe();
    window.addEventListener("online", probe);
    return () => {
      controller.abort();
      window.removeEventListener("online", probe);
    };
  }, [site]);
  const availableShare =
    shareInfo?.site === site && shareInfo.info.shareEnabled
      ? shareInfo.info
      : undefined;

  useEffect(() => {
    void useTabStore.getState().syncTabStore();
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    if (toolId) {
      const tool = useToolboxStore
        .getState()
        .tools.find((t) => t.id === toolId);
      if (tool) useTabStore.getState().addToolTab(tool);
      navigate("/", { replace: true });
    } else if (pathname === "/toolbox") useTabStore.getState().openToolboxTab();
  }, [hydrated, toolId, pathname]);
  const Component = tab?.kind === "tool" ? getToolComponent(tab.toolId) : null;
  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void importFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <DynamicTabs
        ref={tabsRef}
        onSwitch={onTabSwitch}
        onShare={availableShare ? setShareTab : undefined}
      />
      {!hydrated || !ready ? (
        <Loading />
      ) : tab?.kind === "document" ? (
        <DocumentWorkspace
          key={tab.key}
          tabKey={tab.key}
          onShare={availableShare ? () => setShareTab(tab.key) : undefined}
          onImportUrl={() => tabsRef.current?.openImportDialog("url")}
          onImportBase64={() => tabsRef.current?.openImportDialog("base64")}
        />
      ) : (
        <Suspense fallback={<Loading />}>
          {tab?.kind === "toolbox" ? (
            <Toolbox />
          ) : tab && Component ? (
            <ToolContext.Provider value={tab.key}>
              <div className="min-h-0 flex-1">
                <Component key={tab.key} />
              </div>
              <ToolResultActions tabKey={tab.key} />
            </ToolContext.Provider>
          ) : (
            <div className="p-8 text-muted-foreground">{t("未找到工具")}</div>
          )}
        </Suspense>
      )}
      {shareTab && availableShare && (
        <ShareDialog
          tabKey={shareTab}
          site={site}
          info={availableShare}
          onClose={() => setShareTab(undefined)}
        />
      )}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-primary bg-background/90 text-primary">
          <Upload className="mr-3 size-6" />
          {t("释放文件以导入")}
        </div>
      )}
    </div>
  );
}
