import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { RefreshCw, X } from "lucide-react";
import { t, type StaticMessage } from "@/i18n";
import { useLocale } from "@/i18n/useLocale";
import { Button, Switch } from "@/components/ui";
import ExternalLink from "@/components/ExternalLink";
import {
  GroupLabel,
  SectionCard,
} from "@/components/setting/settingPrimitives";
import { saveFile } from "@/platform";
import { startDesktopMenu } from "@/platform/desktopMenu";
import { downloadPercent } from "@/platform/desktopUpdateMenuLabel";
import {
  cancelDesktopDownload,
  checkDesktopUpdate,
  confirmDesktopInstallation,
  deferDesktopUpdate,
  dismissDesktopUpdate,
  downloadDesktopUpdate,
  isUpdateBusy,
  isUpdateDeferred,
  startDesktopUpdateSchedule,
  useUpdateStore,
} from "@/store/useUpdateStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useTabStore } from "@/store/useTabStore";
import { RELEASES_URL, releaseUrl } from "@/utils/appVersion";

const errorMessages: Record<string, StaticMessage> = {
  offline: "当前处于离线状态，请联网后重试",
  timeout: "检查更新超时，请稍后重试",
  network: "无法连接 GitHub，请检查网络后重试",
  "rate-limit": "GitHub 请求过于频繁，请稍后重试",
  invalid: "更新清单缺失、格式错误或不匹配。",
  signature: "更新签名无效，请重新下载。",
  disk: "空间不足，请释放磁盘空间后重试。",
  dmg: "应用正在磁盘映像内运行。请将 Datamorph 拖到“应用程序”后重新打开。",
  permission: "安装目录无法写入，请手动下载安装。",
  install: "安装失败，请重试或手动下载安装。",
  save: "工作区或设置保存失败，更新仍可重试。",
  "save-timeout": "保存超时，更新仍可重试。",
};

const osName = { macos: "macOS", windows: "Windows", linux: "Linux" };

function exportWorkspace() {
  const { tabs, activeTabKey } = useTabStore.getState();
  saveFile(
    "datamorph-workspace.json",
    new Blob([JSON.stringify({ activeTabKey, tabs }, null, 2)], {
      type: "application/json;charset=utf-8",
    }),
  );
}

export function DesktopRuntimeVersion() {
  useLocale();
  const environment = useUpdateStore((s) => s.environment);
  if (!environment) return t("未知");
  if (environment.mode === "development") return t("开发构建");
  return (
    <ExternalLink
      showUrl
      className="text-primary hover:underline"
      href={releaseUrl(environment.version)}
    >
      v{environment.version}
    </ExternalLink>
  );
}

function UpdateControls({ compact = false }: { compact?: boolean }) {
  const locale = useLocale();
  const { environment, stage, release, error, progress, cancelling } =
    useUpdateStore();
  const persistence = useSettingsStore((s) => s.persistentDataEnabled);
  const ignored = useSettingsStore((s) => s.ignoredDesktopUpdate);
  const version = release?.version;
  const ignoredRelease = Boolean(version && ignored === version);
  const url = version ? releaseUrl(version) : RELEASES_URL;
  const manual = environment?.mode === "manual";
  const development = environment?.mode === "development";
  const busy = isUpdateBusy(stage);
  const title = development
    ? t("开发构建")
    : {
        idle: t("尚未检查"),
        checking: t("正在检查更新…"),
        current: t("已是最新正式版"),
        ahead: t("当前版本高于最新正式版"),
        available:
          version && !ignoredRelease
            ? t("发现新版本 v{0}", { 0: version })
            : t("检查更新"),
        downloading: t("正在下载更新…"),
        ready: t("更新已通过验证，可安装。"),
        confirming: t("安装并重启"),
        saving: t("正在保存工作区和设置…"),
        installing: t("正在安装更新…"),
        error: t("更新失败"),
      }[stage];
  const percent = progress
    ? downloadPercent(progress.downloaded, progress.total)
    : undefined;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const mib = (bytes: number) => number.format(bytes / 1024 ** 2);
  const showRelease = Boolean(
    version && (!ignoredRelease || stage !== "available"),
  );
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-sm font-semibold" role="status">
        {title}
      </p>
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {t(errorMessages[error] ?? "更新失败，请重试或手动下载。")}
        </p>
      )}
      {development && (
        <p className="text-xs text-muted-foreground">
          {t("当前为开发构建，无法与正式版本比较。")}
        </p>
      )}
      {manual && stage === "available" && !ignoredRelease && (
        <p className="text-xs text-muted-foreground">
          {t("手动下载安装包以更新当前版本。")}
        </p>
      )}
      {showRelease && stage === "available" && release?.notes && (
        <p className="line-clamp-3 whitespace-pre-line break-words text-xs text-muted-foreground">
          {release.notes}
        </p>
      )}
      {stage === "downloading" && progress && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <progress
            className="block h-2 w-full accent-primary"
            max={100}
            value={percent}
            aria-label={title}
          />
          <p>
            {progress.total
              ? t("{0} / {1} MiB", {
                  0: mib(progress.downloaded),
                  1: mib(progress.total),
                })
              : t("已下载 {0} MiB", { 0: mib(progress.downloaded) })}
          </p>
        </div>
      )}
      {stage === "ready" && !persistence && (
        <p className="text-xs text-muted-foreground">
          {t("本地持久化已关闭。请先导出要保留的内容。")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {showRelease && (
          <ExternalLink
            className="text-xs text-primary hover:underline"
            href={url}
          >
            {t("查看更新日志")}
          </ExternalLink>
        )}
        {(Boolean(error) ||
          (manual && stage === "available" && !ignoredRelease)) && (
          <ExternalLink
            className="text-xs text-primary hover:underline"
            href={url}
          >
            {t("手动下载安装包")}
          </ExternalLink>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {stage === "available" && !ignoredRelease && (
          <>
            {!manual && (
              <Button
                size="sm"
                color="primary"
                onPress={() => void downloadDesktopUpdate()}
              >
                {error ? t("重试") : t("下载更新…")}
              </Button>
            )}
            <Button
              size="sm"
              variant="light"
              onPress={() => deferDesktopUpdate(true)}
            >
              {t("忽略此版本")}
            </Button>
            <Button
              size="sm"
              variant="light"
              onPress={() => deferDesktopUpdate(false)}
            >
              {t("24 小时后提醒")}
            </Button>
          </>
        )}
        {stage === "downloading" && (
          <Button
            size="sm"
            isDisabled={cancelling || !progress}
            onPress={() => void cancelDesktopDownload()}
          >
            {cancelling ? t("正在取消下载…") : t("取消下载")}
          </Button>
        )}
        {stage === "ready" && (
          <>
            <Button
              color="primary"
              size="sm"
              onPress={() => void confirmDesktopInstallation()}
            >
              {t("安装并重启")}
            </Button>
            <Button
              variant="light"
              size="sm"
              onPress={() => deferDesktopUpdate(false)}
            >
              {t("24 小时后提醒")}
            </Button>
            {!persistence && (
              <Button size="sm" onPress={exportWorkspace}>
                {t("导出工作区")}
              </Button>
            )}
          </>
        )}
        {!compact && !development && stage !== "ready" && (
          <Button
            size="sm"
            isDisabled={busy}
            onPress={() => void checkDesktopUpdate()}
          >
            {stage === "error" ? t("重试") : t("检查更新")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function DesktopUpdateAbout() {
  const locale = useLocale();
  const environment = useUpdateStore((s) => s.environment);
  const checking = useSettingsStore((s) => s.autoCheckDesktopUpdates);
  const downloading = useSettingsStore((s) => s.autoDownloadDesktopUpdates);
  const checkedAt = useSettingsStore((s) => s.desktopUpdateCheckedAt);
  return (
    <>
      <GroupLabel>{t("软件更新")}</GroupLabel>
      <SectionCard className="mb-5">
        <div className="space-y-3 p-4">
          {environment && (
            <p className="text-xs text-muted-foreground">
              {osName[environment.os]} ·{" "}
              {environment.arch === "aarch64" && environment.os === "macos"
                ? "Apple Silicon"
                : environment.arch === "aarch64"
                  ? "ARM64"
                  : "x64"}
            </p>
          )}
          <UpdateControls />
          {checkedAt && (
            <p className="text-xs text-muted-foreground">
              {t("上次检查：")}
              <time dateTime={new Date(checkedAt).toISOString()}>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(checkedAt)}
              </time>
            </p>
          )}
        </div>
      </SectionCard>
      <GroupLabel>{t("更新偏好")}</GroupLabel>
      <SectionCard className="mb-5">
        <div className="flex flex-col items-start gap-3 p-4">
          <Switch
            isSelected={checking}
            onValueChange={(autoCheckDesktopUpdates) =>
              useSettingsStore.setState({ autoCheckDesktopUpdates })
            }
          >
            {t("自动检查更新")}
          </Switch>
          <Switch
            isSelected={checking && downloading}
            isDisabled={!checking || environment?.mode !== "native"}
            onValueChange={(autoDownloadDesktopUpdates) =>
              useSettingsStore.setState({ autoDownloadDesktopUpdates })
            }
          >
            {t("自动下载更新")}
          </Switch>
        </div>
      </SectionCard>
    </>
  );
}

export function DesktopIntegration() {
  useLocale();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => startDesktopUpdateSchedule(), []);
  useEffect(() => startDesktopMenu((path) => navigateRef.current(path)), []);
  const { stage, release, dismissed, remindAt } = useUpdateStore();
  const ignored = useSettingsStore((s) => s.ignoredDesktopUpdate);
  const reminder = useSettingsStore((s) => s.desktopUpdateReminder);
  const version = release?.version;
  if (
    !version ||
    dismissed === version ||
    ignored === version ||
    (reminder?.version === version &&
      isUpdateDeferred(version, Math.max(Date.now(), remindAt))) ||
    ![
      "available",
      "downloading",
      "ready",
      "confirming",
      "saving",
      "installing",
    ].includes(stage)
  )
    return null;
  return (
    <aside
      className="fixed bottom-4 right-4 z-[100] w-[min(390px,calc(100vw-2rem))] rounded-xl border border-border bg-background p-3 shadow-lg"
      aria-label={t("软件更新")}
    >
      <div className="flex items-start gap-3">
        <RefreshCw className="mt-0.5 shrink-0 text-primary" size={18} />
        <div className="min-w-0 flex-1">
          <UpdateControls compact />
        </div>
        <Button
          isIconOnly
          size="sm"
          variant="light"
          aria-label={t("关闭")}
          onPress={dismissDesktopUpdate}
        >
          <X size={16} />
        </Button>
      </div>
    </aside>
  );
}
