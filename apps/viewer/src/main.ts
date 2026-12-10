import { createClient } from "@connectrpc/connect";
import {
  AppError,
  createApiTransport,
  ErrorReason,
  ShareService,
} from "@datamorph/api";
import {
  decryptSnapshot,
  deriveKeys,
  parseFragment,
} from "@datamorph/share-crypto";
import "./style.css";

const title = document.querySelector<HTMLHeadingElement>("#title")!;
const form = document.querySelector<HTMLFormElement>("#unlock")!;
const password = document.querySelector<HTMLInputElement>("#password")!;
const unlock = form.querySelector<HTMLButtonElement>("button")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;
const preview = document.querySelector<HTMLElement>("#document")!;
const content = document.querySelector<HTMLPreElement>("#content")!;
const metadata = document.querySelector<HTMLParagraphElement>("#metadata")!;
const copy = document.querySelector<HTMLButtonElement>("#copy")!;
const client = createClient(
  ShareService,
  createApiTransport({ baseUrl: location.origin }),
);

function initialize() {
  let link: ReturnType<typeof parseFragment>;
  try {
    link = parseFragment(location.hash);
  } catch {
    status.textContent = "分享链接无效。";
    return;
  }
  form.hidden = !link.passwordProtected;
  if (link.passwordProtected) password.focus();

  async function load() {
    retry.hidden = true;
    unlock.disabled = true;
    password.disabled = true;
    status.textContent = "正在读取分享…";
    try {
      const { contentKey, accessToken } = await deriveKeys(
        link.id,
        link.linkKey,
        link.passwordProtected ? password.value : undefined,
      );
      const response = await client.readShare(
        { id: link.id, accessToken },
        { timeoutMs: 12_000 },
      );
      const document = decryptSnapshot(response.ciphertext, contentKey);
      title.textContent = document.title || "未命名文档";
      content.textContent = document.content;
      const expires = response.expiresAt;
      const date = expires
        ? new Date(
            Number(expires.seconds) * 1000 +
              Math.trunc(expires.nanos / 1_000_000),
          )
        : undefined;
      metadata.textContent = `${document.language}${date ? ` · 到期时间 ${date.toLocaleString()}` : ""}`;
      status.textContent = "";
      password.value = "";
      form.hidden = true;
      preview.hidden = false;
    } catch (error) {
      const appError = AppError.from(error);
      switch (appError.reason) {
        case ErrorReason.SHARE_ACCESS_DENIED:
          status.textContent = link.passwordProtected
            ? "密码错误，请重试。"
            : "分享链接无效。";
          break;
        case ErrorReason.SHARE_NOT_FOUND:
        case ErrorReason.SHARE_DISABLED:
          status.textContent = "此分享已失效。";
          form.hidden = true;
          break;
        case ErrorReason.RATE_LIMITED: {
          const seconds = Number(appError.metadata.retry_after_seconds);
          const deadline =
            Date.now() +
            (Number.isFinite(seconds) && seconds > 0 ? seconds : 1) * 1000;
          while (Date.now() < deadline) {
            status.textContent = `请求过多，请在 ${Math.ceil((deadline - Date.now()) / 1000)} 秒后重试。`;
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          status.textContent = "可以重试了。";
          retry.hidden = link.passwordProtected;
          break;
        }
        default:
          status.textContent = "暂时无法读取分享，请重试。";
          retry.hidden = link.passwordProtected;
      }
    } finally {
      unlock.disabled = false;
      password.disabled = false;
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!unlock.disabled) void load();
  });
  retry.addEventListener("click", () => void load());
  if (!link.passwordProtected) void load();
}

copy.addEventListener("click", async () => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(content.textContent || "");
    } else {
      const range = document.createRange();
      range.selectNodeContents(content);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      if (!document.execCommand("copy")) throw new Error("Copy failed");
      selection?.removeAllRanges();
    }
    status.textContent = "已复制全文。";
  } catch {
    status.textContent = "复制失败，请手动选择正文复制。";
  }
});

window.addEventListener("hashchange", () => location.reload());
initialize();
