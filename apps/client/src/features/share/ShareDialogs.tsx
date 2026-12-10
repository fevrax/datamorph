import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  AppError,
  ErrorReason,
  ShareTTL,
  type GetServerInfoResponse,
} from "@datamorph/api";
import {
  Button,
  Input,
  Modal,
  ModalContent,
  ModalHeader,
  ModalBody,
} from "@/components/ui";
import { t, type StaticMessage } from "@/i18n";
import { useLocale } from "@/i18n/useLocale";
import { getTabDisplayTitle } from "@/store/useTabMetadata";
import { useTabStore } from "@/store/useTabStore";
import { copyToClipboard } from "@/utils/clipboard";
import { createShare, revokeShare, submitPending } from "./shareClient";
import { listShares, removeShare, type ShareRecord } from "./shareStore";

const errorMessages = {
  [ErrorReason.ERROR_REASON_UNSPECIFIED]: "分享操作失败，请重试。",
  [ErrorReason.SHARE_NOT_FOUND]: "此分享已失效。",
  [ErrorReason.SHARE_ACCESS_DENIED]: "分享凭证无效。",
  [ErrorReason.SHARE_CONFLICT]: "分享记录冲突。",
  [ErrorReason.SHARE_CAPACITY]: "站点分享容量已满。",
  [ErrorReason.SHARE_DISABLED]: "站点未开启分享。",
  [ErrorReason.RATE_LIMITED]: "请求过多，请稍后重试。",
} satisfies Record<ErrorReason, StaticMessage>;

function message(error: unknown): string {
  if (error instanceof RangeError) {
    if (error.message === "title") return t("分享标题最多 200 个字符。");
    if (error.message === "content") return t("分享正文最多 1 MiB。");
    if (error.message === "ciphertext") return t("加密后的文档超过站点限制。");
  }
  const { reason } = AppError.from(error);
  return t(
    errorMessages[reason] ??
      errorMessages[ErrorReason.ERROR_REASON_UNSPECIFIED],
  );
}

const durationLabels: Partial<Record<ShareTTL, StaticMessage>> = {
  [ShareTTL.SHARE_TTL_1H]: "1 小时",
  [ShareTTL.SHARE_TTL_1D]: "1 天",
  [ShareTTL.SHARE_TTL_7D]: "7 天",
  [ShareTTL.SHARE_TTL_30D]: "30 天",
};

export function ShareDialog({
  tabKey,
  site,
  info,
  onClose,
}: {
  tabKey: string;
  site: string;
  info: GetServerInfoResponse;
  onClose: () => void;
}) {
  const locale = useLocale();
  const supported = info.shareTtls.filter((value) => durationLabels[value]);
  const [ttl, setTTL] = useState(
    supported.includes(ShareTTL.SHARE_TTL_7D)
      ? ShareTTL.SHARE_TTL_7D
      : supported[0],
  );
  const [protectedLink, setProtectedLink] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ShareRecord>();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed">();
  const linkId = useId();
  const linkInput = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tab = useTabStore.getState().getTabByKey(tabKey);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  useEffect(() => {
    if (result) linkInput.current?.focus();
  }, [result]);

  async function copyLink(link: string) {
    const copied = await copyToClipboard(link, "", "");
    const input = linkInput.current;
    if (!input) return;

    clearTimeout(copyTimer.current);
    setCopyStatus(copied ? "copied" : "failed");
    if (copied) {
      copyTimer.current = setTimeout(() => setCopyStatus(undefined), 1800);
    } else {
      input.focus();
      input.select();
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !ttl) return;
    const current = useTabStore.getState().getTabByKey(tabKey);
    if (current?.kind !== "document" || current.view === "diff") {
      setError(t("当前文档无法分享。"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      setResult(
        await createShare(
          {
            title: getTabDisplayTitle(current),
            content: current.content,
            language: current.editorSettings.language,
          },
          site,
          ttl,
          info.shareMaxBytes,
          protectedLink ? password : undefined,
        ),
      );
      setPassword("");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <ModalContent>
        <ModalHeader>{t("分享文档")}</ModalHeader>
        <ModalBody>
          {result ? (
            <div className="grid gap-2 pb-3">
              <label htmlFor={linkId} className="text-xs font-medium">
                {t("分享链接")}
              </label>
              <div className="flex flex-col gap-2 min-[540px]:flex-row">
                <Input
                  id={linkId}
                  ref={linkInput}
                  className="min-[540px]:flex-1"
                  classNames={{ inputWrapper: "min-h-9" }}
                  readOnly
                  value={result.link}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button
                  color="primary"
                  className="min-w-28 shrink-0"
                  onPress={() => void copyLink(result.link)}
                >
                  {copyStatus === "copied" ? t("已复制") : t("复制链接")}
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">
                {t("到期时间 {0}", {
                  0: new Date(result.expiresAt).toLocaleString(locale),
                })}
              </p>
              <div role="status" className="text-sm text-muted-foreground">
                {copyStatus === "copied" && (
                  <span className="sr-only">{t("已复制到剪贴板")}</span>
                )}
                {copyStatus === "failed" && t("复制失败，请手动复制")}
              </div>
            </div>
          ) : (
            <form className="grid gap-3" onSubmit={submit}>
              <p className="break-all">{tab && getTabDisplayTitle(tab)}</p>
              <p className="text-muted-foreground">
                {t("文档将在本地加密后上传至 {0}。", { 0: site })}
              </p>
              <label className="grid gap-1">
                {t("有效期")}
                <select
                  className="rounded border bg-background p-2"
                  value={ttl}
                  onChange={(event) =>
                    setTTL(Number(event.target.value) as ShareTTL)
                  }
                  disabled={busy}
                >
                  {supported.map((value) => (
                    <option key={value} value={value}>
                      {t(durationLabels[value]!)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={protectedLink}
                  disabled={busy}
                  onChange={(event) => setProtectedLink(event.target.checked)}
                />
                {t("需要密码")}
              </label>
              {protectedLink && (
                <label className="grid gap-1">
                  {t("分享密码")}
                  <input
                    className="rounded border bg-background p-2"
                    type="password"
                    required
                    autoComplete="new-password"
                    disabled={busy}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
              )}
              <Button type="submit" isDisabled={busy || !ttl}>
                {t(busy ? "正在创建分享…" : "创建分享")}
              </Button>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

export function MyShares({ onClose }: { onClose: () => void }) {
  const locale = useLocale();
  const [records, setRecords] = useState<ShareRecord[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = async () => setRecords(await listShares());
  useEffect(() => {
    void refresh().catch((cause) => setError(message(cause)));
  }, []);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal isOpen onClose={onClose}>
      <ModalContent>
        <ModalHeader>{t("我的分享")}</ModalHeader>
        <ModalBody>
          {records?.length === 0 && <p>{t("暂无本地分享记录。")}</p>}
          <ul className="grid max-h-[55vh] gap-3 overflow-y-auto">
            {records?.map((record) => {
              const expired = record.expiresAt <= Date.now();
              return (
                <li key={record.id} className="grid gap-1 rounded border p-3">
                  <strong className="break-all">{record.title}</strong>
                  <span className="text-sm text-muted-foreground">
                    {record.site} ·{" "}
                    {t("创建时间 {0}", {
                      0: new Date(record.createdAt).toLocaleString(locale),
                    })}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t("到期时间 {0}", {
                      0: new Date(record.expiresAt).toLocaleString(locale),
                    })}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {expired ? (
                      <Button
                        isDisabled={busy}
                        onPress={() => void run(() => removeShare(record.id))}
                      >
                        {t("清除记录")}
                      </Button>
                    ) : (
                      <>
                        {record.state === "pending" ? (
                          <Button
                            isDisabled={busy}
                            onPress={() =>
                              void run(() => submitPending(record))
                            }
                          >
                            {t("重试创建")}
                          </Button>
                        ) : (
                          <Button
                            onPress={() => void copyToClipboard(record.link)}
                          >
                            {t("复制链接")}
                          </Button>
                        )}
                        <Button
                          isDisabled={busy}
                          onPress={() => void run(() => revokeShare(record))}
                        >
                          {t("撤销分享")}
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {error && <p role="alert">{error}</p>}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
