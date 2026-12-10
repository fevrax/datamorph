import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Spinner,
} from "@/components/ui";
import { t } from "@/i18n";
import { useLocale } from "@/i18n/useLocale";
import { flushTabStore, useTabStore } from "@/store/useTabStore";
import toast from "@/utils/toast";
import { readShareSnapshot } from "./shareClient";
import {
  classifyShareReadError,
  openSharedSnapshotInStore,
  parseShareLocation,
  type ParsedShareLocation,
  type ShareReadErrorKind,
} from "./shareLink";

type ShareOpenStatus =
  | { state: "idle" }
  | { state: "loading" }
  | {
      state: "error";
      kind: ShareReadErrorKind;
      retryable: boolean;
      hideForm: boolean;
    }
  | { state: "rate_limited"; deadline: number; remaining: number }
  | { state: "ready_to_retry" };

function errorStatusText(kind: ShareReadErrorKind): string {
  switch (kind) {
    case "wrong_password":
      return t("密码错误，请重试。");
    case "invalid_link":
      return t("分享链接无效。");
    case "unavailable":
      return t("此分享已失效。");
    case "decrypt":
      return t("分享内容解密失败，请检查链接是否完整。");
    default:
      return t("暂时无法读取分享，请重试。");
  }
}

function readCurrentShareLocation(): ParsedShareLocation | null {
  if (typeof window === "undefined") return null;
  return parseShareLocation(window.location);
}

export function ShareOpenModal() {
  useLocale();
  const navigate = useNavigate();
  const [share, setShare] = useState<ParsedShareLocation | null>(
    readCurrentShareLocation,
  );
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<ShareOpenStatus>({ state: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const hasShareRef = useRef(Boolean(share));
  const passwordInputRef = useRef<HTMLInputElement>(null);

  hasShareRef.current = Boolean(share);

  const clearShareUrl = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPassword("");
    setStatus({ state: "idle" });
    setShare(null);
    navigate("/", { replace: true });
    if (typeof window !== "undefined") {
      window.history.replaceState(window.history.state, "", "/");
    }
  }, [navigate]);

  useEffect(() => {
    const syncLocation = () => {
      const next = readCurrentShareLocation();
      if (!next) {
        if (!hasShareRef.current) return;
        abortRef.current?.abort();
        abortRef.current = null;
        setPassword("");
        setStatus({ state: "idle" });
        setShare(null);
        return;
      }
      abortRef.current?.abort();
      abortRef.current = null;
      setPassword("");
      setStatus({ state: "idle" });
      setShare(next);
    };
    window.addEventListener("hashchange", syncLocation);
    window.addEventListener("popstate", syncLocation);
    return () => {
      window.removeEventListener("hashchange", syncLocation);
      window.removeEventListener("popstate", syncLocation);
    };
  }, []);

  const loadShare = useCallback(
    async (
      target: Extract<ParsedShareLocation, { valid: true }>,
      secret?: string,
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus({ state: "loading" });

      try {
        const site = window.location.origin;
        const result = await readShareSnapshot(
          target.id,
          target.linkKey,
          site,
          secret,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        await useTabStore.getState().syncTabStore();
        if (controller.signal.aborted) return;

        const opened = openSharedSnapshotInStore(useTabStore.getState(), {
          shareId: target.shareId,
          site,
          snapshot: result.snapshot,
          expiresAt: result.expiresAt,
        });
        await flushTabStore().catch(() => {});
        clearShareUrl();
        toast.success(
          opened.outcome === "focused"
            ? t("已切换到已打开的分享文档")
            : t("已在新标签页打开分享文档"),
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        const classified = classifyShareReadError(
          error,
          target.passwordProtected,
        );
        if (classified.kind === "rate_limited") {
          const seconds = classified.retryAfterSeconds ?? 1;
          const deadline = Date.now() + seconds * 1000;
          setStatus({
            state: "rate_limited",
            deadline,
            remaining: Math.ceil(seconds),
          });
        } else {
          setStatus({
            state: "error",
            kind: classified.kind,
            retryable: classified.retryable,
            hideForm: classified.hideForm,
          });
        }
      }
    },
    [clearShareUrl],
  );

  useEffect(() => {
    if (!share) return;
    if (!share.valid) {
      setStatus({
        state: "error",
        kind: "invalid_link",
        retryable: false,
        hideForm: true,
      });
      return;
    }
    if (!share.passwordProtected) {
      void loadShare(share);
    } else {
      setStatus({ state: "idle" });
      queueMicrotask(() => passwordInputRef.current?.focus());
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [share, loadShare]);

  useEffect(() => {
    if (status.state !== "rate_limited") return;
    const tick = () => {
      const leftMs = status.deadline - Date.now();
      if (leftMs <= 0) {
        setStatus({ state: "ready_to_retry" });
      } else {
        const remaining = Math.ceil(leftMs / 1000);
        setStatus((prev) =>
          prev.state === "rate_limited" && prev.remaining !== remaining
            ? { ...prev, remaining }
            : prev,
        );
      }
    };
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [status]);

  useEffect(() => {
    if (
      share?.valid &&
      share.passwordProtected &&
      status.state === "error" &&
      status.kind === "wrong_password"
    ) {
      passwordInputRef.current?.focus();
      passwordInputRef.current?.select();
    }
  }, [share, status]);

  if (!share) return null;

  const isLoading = status.state === "loading";
  const isRateLimited = status.state === "rate_limited";
  const hideForm =
    !share.valid ||
    !share.passwordProtected ||
    (status.state === "error" && status.hideForm);
  const showRetryButton =
    share.valid &&
    !share.passwordProtected &&
    (status.state === "ready_to_retry" ||
      (status.state === "error" && status.retryable));

  const statusText = (() => {
    switch (status.state) {
      case "loading":
        return t("正在读取分享…");
      case "error":
        return errorStatusText(status.kind);
      case "rate_limited":
        return t("请求过多，请在 {0} 秒后重试。", { 0: status.remaining });
      case "ready_to_retry":
        return t("可以重试了。");
      default:
        return "";
    }
  })();

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!share.valid || isLoading || isRateLimited) return;
    void loadShare(share, password);
  };

  return (
    <Modal isOpen onClose={clearShareUrl}>
      <ModalContent>
        <ModalHeader>{t("打开分享文档")}</ModalHeader>
        <ModalBody>
          {!hideForm && (
            <form className="grid gap-3 pb-3" onSubmit={handleSubmit}>
              <p className="text-sm text-muted-foreground">
                {t("请输入密码以解密并在新标签页打开此分享文档。")}
              </p>
              <label className="grid gap-1 text-sm">
                {t("分享密码")}
                <input
                  ref={passwordInputRef}
                  className="rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  type="password"
                  required
                  autoComplete="off"
                  disabled={isLoading || isRateLimited}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onPress={clearShareUrl}>
                  {t("取消")}
                </Button>
                <Button
                  type="submit"
                  color="primary"
                  isDisabled={isLoading || isRateLimited}
                  isLoading={isLoading}
                >
                  {t("查看文档")}
                </Button>
              </div>
            </form>
          )}
          {isLoading && hideForm && (
            <div className="flex items-center gap-3 py-2">
              <Spinner size="sm" />
              <p className="text-sm text-muted-foreground" role="status">
                {statusText}
              </p>
            </div>
          )}
          {!(isLoading && hideForm) && statusText && (
            <p
              className={
                status.state === "error"
                  ? "text-sm text-destructive"
                  : "text-sm text-muted-foreground"
              }
              role="status"
              aria-live="polite"
            >
              {statusText}
            </p>
          )}
        </ModalBody>
        {hideForm && (
          <ModalFooter>
            {showRetryButton && share.valid && (
              <Button color="primary" onPress={() => void loadShare(share)}>
                {t("重试")}
              </Button>
            )}
            <Button variant="outline" onPress={clearShareUrl}>
              {isLoading ? t("取消") : t("返回编辑器")}
            </Button>
          </ModalFooter>
        )}
      </ModalContent>
    </Modal>
  );
}
